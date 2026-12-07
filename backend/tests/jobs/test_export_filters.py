# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The view export passes the viewer's current quick filters to the renderer."""
from types import SimpleNamespace

from chartlane.jobs import exports


def test_render_export_forwards_filters_to_the_renderer(monkeypatch):
    seen = {}

    def fake_render(workbook_id, view, fmt, token, **kwargs):
        seen.update(kwargs, workbook_id=workbook_id, view=view, fmt=fmt)
        return b"png-bytes"

    class Db:
        def commit(self):
            pass

    monkeypatch.setattr(exports.render, "render_view", fake_render)
    monkeypatch.setattr(
        exports.security, "issue_session", lambda *a, **k: ("tok", SimpleNamespace(id=1))
    )
    monkeypatch.setattr(exports.security, "revoke_session", lambda *a, **k: None)
    monkeypatch.setattr(exports, "get_settings", lambda: object())
    cur = SimpleNamespace(user=object(), site=SimpleNamespace(id=1))
    quick = '[{"field":"Region","values":["West"],"exclude":false}]'

    out = exports._render_export(Db(), cur, 7, "Overview", "png", filters=quick)
    assert out == b"png-bytes"
    assert seen["filters"] == quick and seen["view"] == "Overview"

    seen.clear()
    exports._render_export(Db(), cur, 7, "Overview", "png")
    assert "filters" not in seen
