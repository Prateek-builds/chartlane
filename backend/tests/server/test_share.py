# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Share > Invite people: mail a link to site users who can read the workbook (written for M20 ix-server-1)."""
from chartlane.jobs.models import JobRow
from chartlane.server import models as m

from .conftest import Api, wb_content  # noqa: F401

S = "/api/server"


def setup_wb(api):
    pid = api.project("Share")
    api.grant("projects", pid, ("user", api.uid["carol"], ["Read", "Write"]))
    r = api.as_("carol").post(S + "/workbooks/publish", json={"name": "Shared WB", "projectId": pid, "content": wb_content("Shared WB")})
    assert r.status_code == 201, r.text
    wid = r.json()["id"]
    api.grant("workbooks", wid, ("user", api.uid["erin"], ["Read"]), ("user", api.uid["vic"], ["Read"]))
    with api.factory() as db:
        for name in ("erin", "vic", "lee"):
            db.query(m.User).filter_by(username=name).one().email = name + "@example.org"
        db.query(m.User).filter_by(username="pat").one().email = None
        db.commit()
    return wid


def mails(api):
    with api.factory() as db:
        return [j.payload for j in db.query(JobRow).filter(JobRow.kind == "mail").order_by(JobRow.id)]


def test_invitations_go_to_readers_with_an_email(api):
    wid = setup_wb(api)
    r = api.as_("carol").post("%s/workbooks/%d/share" % (S, wid), json={"view": "Sheet 1", "recipients": ["erin", "VIC@example.org", "lee", "pat", "nobody"], "message": "Have a look"})
    assert r.status_code == 200, r.text
    got = {x["recipient"]: x["status"] for x in r.json()["results"]}
    assert got == {"erin": "sent", "VIC@example.org": "sent", "lee": "no_access", "pat": "no_access", "nobody": "unknown"}
    assert r.json()["sent"] == 2
    sent = mails(api)
    assert sorted(p["to"][0] for p in sent) == ["erin@example.org", "vic@example.org"]
    text = sent[0]["text"]
    assert "Shared WB" in text and "Have a look" in text and "/server#/workbooks/%d/v/Sheet%%201" % wid in text


def test_no_email_on_file_is_reported(api):
    wid = setup_wb(api)
    api.grant("workbooks", wid, ("user", api.uid["pat"], ["Read"]))
    r = api.as_("carol").post("%s/workbooks/%d/share" % (S, wid), json={"view": "Sheet 1", "recipients": ["pat"]})
    assert r.json()["results"] == [{"recipient": "pat", "status": "no_email"}] and mails(api) == []


def test_needs_the_share_capability_and_valid_input(api):
    wid = setup_wb(api)
    body = {"view": "Sheet 1", "recipients": ["vic"]}
    assert api.as_("vic").post("%s/workbooks/%d/share" % (S, wid), json=body).status_code == 403     # Read but no ShareView
    assert api.as_("lee").post("%s/workbooks/%d/share" % (S, wid), json=body).status_code == 404     # cannot even see it
    assert api.anon().post("%s/workbooks/%d/share" % (S, wid), json=body).status_code == 401
    assert api.as_("carol").post("%s/workbooks/%d/share" % (S, wid), json={"view": "Sheet 1", "recipients": []}).status_code == 422
    assert api.as_("carol").post("%s/workbooks/%d/share" % (S, wid), json={"view": "Sheet 1", "recipients": ["x"] * 51}).status_code == 422
    assert mails(api) == []
