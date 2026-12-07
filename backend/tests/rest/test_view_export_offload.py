# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""I3: REST image/pdf view exports fall back to the worker like /api/server/.../export does (api hosts have no browser)."""
from fastapi import Response

from tests.rest.conftest import source_site, rest  # noqa: F401
from tests.server.conftest import api, db  # noqa: F401


def view_id(rest, source_site):
    return rest.as_("erin").get(rest.url("/workbooks/%s/views" % source_site["W1"])).json()["views"]["view"][0]["id"]


def test_image_and_pdf_are_offloaded_when_the_api_cannot_render(api, rest, source_site, monkeypatch):
    from chartlane.api import server_exports
    from chartlane.jobs import exports
    calls = []

    def cannot(db, cur, workbook_id, view, fmt):
        raise exports.RenderUnavailable("no browser on this host")

    def offloaded(db, cur, workbook_id, view, fmt):
        calls.append((workbook_id, view, fmt, cur.user.id))
        return Response(content=b"%PDF-worker" if fmt == "pdf" else b"\x89PNG-worker", media_type="application/pdf" if fmt == "pdf" else "image/png")

    monkeypatch.setattr(exports, "export_view", cannot)
    monkeypatch.setattr(server_exports, "_offloaded_export", offloaded)
    vid = view_id(rest, source_site)
    r = rest.as_("erin").get(rest.url("/views/%s/pdf" % vid))
    assert r.status_code == 200 and r.content == b"%PDF-worker" and r.headers["content-type"] == "application/pdf"
    r = rest.as_("erin").get(rest.url("/views/%s/image" % vid))
    assert r.status_code == 200 and r.content.startswith(b"\x89PNG")
    assert [c[2] for c in calls] == ["pdf", "png"] and calls[0][0] == source_site["W1"] and calls[0][3] == api.uid["erin"]


def test_a_202_from_the_worker_is_passed_through(api, rest, source_site, monkeypatch):
    from fastapi.responses import JSONResponse
    from chartlane.api import server_exports
    from chartlane.jobs import exports

    monkeypatch.setattr(exports, "export_view", lambda *a, **k: (_ for _ in ()).throw(exports.RenderUnavailable("x")))
    monkeypatch.setattr(server_exports, "_offloaded_export", lambda *a, **k: JSONResponse(status_code=202, content={"jobId": 7, "status": "running", "statusUrl": "/api/server/exports/7", "downloadUrl": "/api/server/exports/7/download"}))
    r = rest.as_("erin").get(rest.url("/views/%s/pdf" % view_id(rest, source_site)))
    assert r.status_code == 202 and r.json()["jobId"] == 7


def test_csv_never_goes_to_the_worker_and_errors_keep_their_codes(api, rest, source_site, monkeypatch):
    from chartlane.api import server_exports
    from chartlane.jobs import exports
    monkeypatch.setattr(server_exports, "_offloaded_export", lambda *a, **k: (_ for _ in ()).throw(AssertionError("offloaded")))
    monkeypatch.setattr(exports, "export_view", lambda db, cur, wid, view, fmt: ("x.csv", "text/csv", b"a,b\n1,2\n"))
    vid = view_id(rest, source_site)
    assert rest.as_("erin").get(rest.url("/views/%s/data" % vid)).content == b"a,b\n1,2\n"
    monkeypatch.setattr(exports, "export_view", lambda *a, **k: (_ for _ in ()).throw(exports.RenderUnavailable("x")))
    assert rest.as_("erin").get(rest.url("/views/%s/data" % vid)).status_code in (400, 502, 503)      # data formats cannot be rendered: no offload
    hidden = rest.as_("admin").get(rest.url("/workbooks/%s/views" % source_site["W2"])).json()["views"]["view"][0]["id"]
    assert rest.as_("erin").get(rest.url("/views/%s/pdf" % hidden)).status_code == 404
