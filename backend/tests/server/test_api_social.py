# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Favourites, recents, search, custom views, comments over HTTP."""
from .conftest import wb_content

S = "/api/server"


def setup(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read", "Filter", "ViewComments", "AddComment"]))
    api.default_grant(pid, "datasources", ("group", api.gid["analysts"], ["Read", "Connect"]))
    return pid


def pub(api, pid, name, user="pat", **kw):
    body = {"name": name, "projectId": pid, "content": wb_content(name)}
    body.update(kw)
    r = api.as_(user).post(S + "/workbooks/publish", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_favorites_roundtrip_and_flag(api):
    pid = setup(api)
    wb = pub(api, pid, "Q1")
    erin = api.as_("erin")
    assert erin.get(S + "/favorites").json() == []
    assert erin.put("%s/favorites/workbook/%d" % (S, wb["id"])).status_code in (200, 204)
    assert erin.put("%s/favorites/workbook/%d" % (S, wb["id"])).status_code in (200, 204)         # idempotent
    favs = erin.get(S + "/favorites").json()
    assert len(favs) == 1 and favs[0]["itemType"] == "workbook" and favs[0]["itemId"] == wb["id"] and favs[0]["name"] == "Q1"
    assert erin.get("%s/workbooks/%d" % (S, wb["id"])).json()["favorite"] is True
    assert api.as_("vic").get("%s/workbooks/%d" % (S, wb["id"])).json()["favorite"] is False
    assert erin.delete("%s/favorites/workbook/%d" % (S, wb["id"])).status_code in (200, 204)
    assert erin.get(S + "/favorites").json() == []


def test_favorites_respect_permissions(api):
    pid = setup(api)
    wb = pub(api, pid, "Q1")
    assert api.as_("carol").put("%s/favorites/workbook/%d" % (S, wb["id"])).status_code == 404
    api.as_("erin").put("%s/favorites/workbook/%d" % (S, wb["id"]))
    api.grant("workbooks", wb["id"], as_="pat")                                                  # erin loses access
    assert api.as_("erin").get(S + "/favorites").json() == []
    assert api.as_("erin").put(S + "/favorites/bogus/1").status_code == 422
    p2 = api.as_("erin").put("%s/favorites/project/%d" % (S, pid))
    assert p2.status_code == 404                                                                 # erin cannot see the project (no Read on it, only items inside lost)


def test_recents_follow_views_newest_first(api):
    pid = setup(api)
    a, b, c = pub(api, pid, "A"), pub(api, pid, "B"), pub(api, pid, "C")
    erin = api.as_("erin")
    for w in (a, b, a, c):
        assert erin.post(S + "/usage", json={"itemType": "workbook", "itemId": w["id"], "action": "view"}).status_code in (200, 201, 204)
    assert [r["name"] for r in erin.get(S + "/recents").json()] == ["C", "A", "B"]
    assert len(erin.get(S + "/recents?limit=2").json()) == 2
    assert api.as_("vic").get(S + "/recents").json() == []                                       # per user
    api.grant("workbooks", c["id"], as_="pat")
    assert [r["name"] for r in erin.get(S + "/recents").json()] == ["A", "B"]                    # no longer readable
    assert erin.post(S + "/usage", json={"itemType": "workbook", "itemId": a["id"], "action": "publish"}).status_code == 422   # clients may only log views
    assert api.as_("carol").post(S + "/usage", json={"itemType": "workbook", "itemId": a["id"], "action": "view"}).status_code == 404


def test_search_ranking_and_permissions(api):
    pid = setup(api)
    pub(api, pid, "Revenue", description="money")
    pub(api, pid, "Quarterly revenue")
    pub(api, pid, "Costs", description="mentions revenue", tags=["misc"])
    pub(api, pid, "Plain", tags=["revenue"])
    pub(api, pid, "Views", content={**wb_content("Views", sheets=("Revenue Sheet",), dashboards=())})
    ds = api.as_("pat").post(S + "/datasources/publish", json={"name": "Revenue Facts", "projectId": pid, "content": {"name": "x"}}).json()
    api.as_("ada").post("%s/datasources/%d/certify" % (S, ds["id"]), json={"certified": True})
    got = api.as_("erin").get(S + "/search?q=revenue").json()
    order = [(r["type"], r["name"]) for r in got]
    assert order[0] == ("workbook", "Revenue") or order[0] == ("datasource", "Revenue Facts")          # name prefix first
    prefix = [n for t, n in order[:2]]
    assert set(prefix) == {"Revenue", "Revenue Facts"}
    assert order[2] == ("workbook", "Quarterly revenue")                                                # name contains
    assert {n for t, n in order[3:]} == {"Costs", "Plain", "Views"}                                    # description, tag, view name
    only_ds = api.as_("erin").get(S + "/search?q=revenue&types=datasource").json()
    assert [r["name"] for r in only_ds] == ["Revenue Facts"]
    assert only_ds[0]["certified"] is True
    assert api.as_("carol").get(S + "/search?q=revenue").json() == []                                  # nothing readable
    assert api.as_("erin").get(S + "/search?q=").json() == []
    assert api.as_("erin").get(S + "/search?q=%25").json() == []


def test_search_certified_first_on_equal_rank(api):
    pid = setup(api)
    for n in ["Sales A", "Sales B"]:
        api.as_("pat").post(S + "/datasources/publish", json={"name": n, "projectId": pid, "content": {"name": n}})
    ds = [d for d in api.as_("ada").get(S + "/datasources").json()["items"] if d["name"] == "Sales B"][0]
    api.as_("ada").post("%s/datasources/%d/certify" % (S, ds["id"]), json={"certified": True})
    got = api.as_("erin").get(S + "/search?q=sales&types=datasource").json()
    assert [r["name"] for r in got] == ["Sales B", "Sales A"]


# ---------------------------------------------------------------- custom views
def test_custom_views(api):
    pid = setup(api)
    wb = pub(api, pid, "Q1")
    erin, vic = api.as_("erin"), api.as_("vic")
    url = "%s/workbooks/%d/custom-views" % (S, wb["id"])
    mine = erin.post(url, json={"name": "East only", "viewName": "Sheet 1", "state": {"filters": {"Region": ["East"]}}, "shared": False})
    assert mine.status_code in (200, 201) and mine.json()["ownerId"] == api.uid["erin"] and mine.json()["state"] == {"filters": {"Region": ["East"]}}
    shared = erin.post(url, json={"name": "West", "viewName": "Sheet 1", "state": {"filters": {"Region": ["West"]}}, "shared": True}).json()
    assert [v["name"] for v in erin.get(url).json()] == ["East only", "West"]
    assert [v["name"] for v in vic.get(url).json()] == ["West"]                                  # private one is hidden
    assert erin.post(url, json={"name": "West", "viewName": "Sheet 1", "state": {}}).status_code == 409
    assert vic.patch("%s/custom-views/%d" % (S, shared["id"]), json={"name": "hack"}).status_code in (403, 404)
    assert vic.delete("%s/custom-views/%d" % (S, shared["id"])).status_code in (403, 404)
    r = erin.patch("%s/custom-views/%d" % (S, shared["id"]), json={"name": "West 2", "shared": False})
    assert r.status_code == 200 and r.json()["name"] == "West 2" and r.json()["shared"] is False
    assert [v["name"] for v in vic.get(url).json()] == []
    assert erin.delete("%s/custom-views/%d" % (S, mine.json()["id"])).status_code in (200, 204)
    assert api.as_("carol").get(url).status_code == 404
    assert api.as_("carol").post(url, json={"name": "x", "viewName": "Sheet 1", "state": {}}).status_code == 404
    assert erin.post(url, json={"name": "", "viewName": "Sheet 1", "state": {}}).status_code == 422
    assert erin.post(url, json={"name": "Bad", "viewName": "No such sheet", "state": {}}).status_code == 422


# ---------------------------------------------------------------- comments
def test_comments(api):
    pid = setup(api)
    wb = pub(api, pid, "Q1")
    url = "%s/workbooks/%d/comments" % (S, wb["id"])
    erin, vic = api.as_("erin"), api.as_("vic")
    c1 = erin.post(url, json={"body": "Looks right", "viewName": "Sheet 1"})
    assert c1.status_code in (200, 201) and c1.json()["body"] == "Looks right" and c1.json()["userName"] and c1.json()["viewName"] == "Sheet 1"
    erin.post(url, json={"body": "Overall note"})
    assert [c["body"] for c in vic.get(url).json()] == ["Looks right", "Overall note"] or [c["body"] for c in vic.get(url).json()] == ["Overall note", "Looks right"]
    assert [c["body"] for c in vic.get(url + "?viewName=Sheet 1").json()] == ["Looks right"]
    assert erin.post(url, json={"body": "   "}).status_code == 422
    assert erin.post(url, json={"body": "x" * 10001}).status_code == 422
    assert vic.delete("%s/comments/%d" % (S, c1.json()["id"])).status_code in (403, 404)         # not the author
    assert erin.delete("%s/comments/%d" % (S, c1.json()["id"])).status_code in (200, 204)       # author
    assert [c["body"] for c in vic.get(url).json()] == ["Overall note"]
    other = erin.get(url).json()[0]
    assert api.as_("ada").delete("%s/comments/%d" % (S, other["id"])).status_code in (200, 204)  # admin
    assert erin.get(url).json() == []


def test_comment_capabilities(api):
    pid = setup(api)
    wb = pub(api, pid, "Q1")
    url = "%s/workbooks/%d/comments" % (S, wb["id"])
    api.grant("workbooks", wb["id"], ("group", api.gid["analysts"], ["Read", "ViewComments"]), as_="pat")      # no AddComment
    assert api.as_("erin").post(url, json={"body": "hi"}).status_code == 403
    api.grant("workbooks", wb["id"], ("group", api.gid["analysts"], ["Read"]), as_="pat")                       # no ViewComments
    assert api.as_("erin").get(url).status_code == 403
    assert api.as_("carol").get(url).status_code == 404


def test_custom_view_default_is_personal_and_unique_per_view(api):
    pid = setup(api)
    wb = pub(api, pid, "Q2")
    erin, vic = api.as_("erin"), api.as_("vic")
    url = "%s/workbooks/%d/custom-views" % (S, wb["id"])
    a = erin.post(url, json={"name": "A", "viewName": "Sheet 1", "state": {}, "shared": True, "isDefault": True}).json()
    b = erin.post(url, json={"name": "B", "viewName": "Sheet 1", "state": {}}).json()
    other = erin.post(url, json={"name": "C", "viewName": "Sheet 2", "state": {}, "isDefault": True}).json()
    assert a["isDefault"] is True and b["isDefault"] is False
    # making B the default clears A (same owner, workbook and view) but not C (another view)
    assert erin.patch("%s/custom-views/%d" % (S, b["id"]), json={"isDefault": True}).json()["isDefault"] is True
    got = {v["name"]: v["isDefault"] for v in erin.get(url).json()}
    assert got == {"A": False, "B": True, "C": True}
    # a shared view is another user's default only if they make their own copy: vic sees no default
    assert [v["isDefault"] for v in vic.get(url).json()] == [False]
    assert erin.patch("%s/custom-views/%d" % (S, b["id"]), json={"isDefault": False}).json()["isDefault"] is False
    assert erin.post(url, json={"name": "D", "viewName": "Sheet 1", "state": {}, "isDefault": "yes"}).status_code == 422
    assert other["isDefault"] is True


def test_view_tags_survive_republishing_and_count_per_type(api):
    pid = setup(api)
    wb = pub(api, pid, "Tagged")
    carol, erin = api.as_("pat"), api.as_("erin")
    detail = carol.get("%s/workbooks/%d" % (S, wb["id"])).json()
    view = detail["views"][0]["name"]
    assert detail["views"][0]["tags"] == []
    url = "%s/workbooks/%d/views/%s/tags" % (S, wb["id"], view.replace(" ", "%20"))
    r = carol.put(url, json={"tags": ["finance", " Q4 ", "finance"]})
    assert r.status_code == 200 and r.json()["tags"] == ["finance", "Q4"]
    assert erin.put(url, json={"tags": ["x"]}).status_code in (403, 404)            # no Write on the workbook
    assert carol.put(url, json={"tags": "nope"}).status_code == 422
    assert carol.put("%s/workbooks/%d/views/Nope/tags" % (S, wb["id"]), json={"tags": []}).status_code == 404
    counts = carol.get(S + "/tags?type=view").json()
    assert {c["tag"]: c["count"] for c in counts} == {"finance": 1, "Q4": 1}
    # a new revision (republish through save) keeps the view tags
    content = carol.get("%s/workbooks/%d/content" % (S, wb["id"])).json()
    assert carol.put("%s/workbooks/%d/content" % (S, wb["id"]), json={"content": content}).status_code == 200
    again = carol.get("%s/workbooks/%d" % (S, wb["id"])).json()
    assert again["views"][0]["tags"] == ["finance", "Q4"]
