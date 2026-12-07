# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collections: create, add content, share, permissions."""
from .conftest import Api, wb_content  # noqa: F401

S = "/api/server"


def make(api):
    pid = api.project("Coll")
    api.grant("projects", pid, ("user", api.uid["carol"], ["Read", "Write"]))
    wb = api.as_("carol").post(S + "/workbooks/publish", json={"name": "Coll WB", "projectId": pid, "content": wb_content("Coll WB")}).json()
    secret = api.as_("carol").post(S + "/workbooks/publish", json={"name": "Hidden WB", "projectId": pid, "content": wb_content("Hidden WB")}).json()
    api.grant("workbooks", wb["id"], ("user", api.uid["erin"], ["Read"]), ("user", api.uid["vic"], ["Read"]))
    return wb, secret


def test_create_add_list_and_remove(api):
    wb, secret = make(api)
    c = api.as_("erin")
    col = c.post(S + "/collections", json={"name": "Q4 reports", "description": "for the board"}).json()
    assert col["name"] == "Q4 reports" and col["mine"] is True and col["itemCount"] == 0 and col["shared"] is False
    assert c.post(S + "/collections", json={"name": "Q4 reports"}).status_code == 409
    assert c.post(S + "/collections", json={"name": " "}).status_code == 422
    got = c.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "workbook", "itemId": wb["id"]}).json()
    assert [i["name"] for i in got["items"]] == ["Coll WB"] and got["itemCount"] == 1
    again = c.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "workbook", "itemId": wb["id"]}).json()
    assert again["itemCount"] == 1                                                              # adding twice keeps one
    assert c.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "workbook", "itemId": secret["id"]}).status_code == 404   # cannot read it
    assert c.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "flow", "itemId": 1}).status_code == 422
    assert [x["name"] for x in c.get(S + "/collections").json()] == ["Q4 reports"]
    after = c.delete("%s/collections/%d/items/workbook/%d" % (S, col["id"], wb["id"])).json()
    assert after["items"] == []
    assert c.delete("%s/collections/%d" % (S, col["id"])).status_code == 200
    assert c.get("%s/collections/%d" % (S, col["id"])).status_code == 404


def test_private_by_default_shared_is_read_only_and_hides_unreadable_items(api):
    wb, secret = make(api)
    pat = api.as_("pat")
    api.grant("workbooks", secret["id"], ("user", api.uid["pat"], ["Read"]))                    # grants replace the rules: erin keeps hers below
    api.grant("workbooks", wb["id"], ("user", api.uid["pat"], ["Read"]), ("user", api.uid["erin"], ["Read"]))
    col = pat.post(S + "/collections", json={"name": "Mix"}).json()
    for w in (wb, secret):
        pat.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "workbook", "itemId": w["id"]})
    erin = api.as_("erin")
    assert erin.get("%s/collections/%d" % (S, col["id"])).status_code == 404                    # private
    assert [x["name"] for x in erin.get(S + "/collections").json()] == []
    assert pat.patch("%s/collections/%d" % (S, col["id"]), json={"shared": True, "description": "team"}).json()["shared"] is True
    seen = erin.get("%s/collections/%d" % (S, col["id"])).json()
    assert [i["name"] for i in seen["items"]] == ["Coll WB"] and seen["hiddenCount"] == 1       # erin cannot read Hidden WB
    assert seen["mine"] is False
    assert erin.patch("%s/collections/%d" % (S, col["id"]), json={"name": "x"}).status_code == 403
    assert erin.delete("%s/collections/%d" % (S, col["id"])).status_code == 403
    assert erin.post("%s/collections/%d/items" % (S, col["id"]), json={"itemType": "workbook", "itemId": wb["id"]}).status_code == 403
    assert api.anon().get(S + "/collections").status_code == 401
