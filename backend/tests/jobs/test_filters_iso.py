# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Explore filters (tags, owner, certified), tag catalogue, ISO timestamps of extract info."""
import datetime as dt

from chartlane.jobs import scheduler as sch
from chartlane.jobs.worker import Worker
from tests.server.conftest import wb_content  # noqa: F401

S = "/api/server"


def pub(jx, name, user="ada", tags=(), **kw):
    r = jx.as_(user).post(S + "/workbooks/publish", json=dict({"name": name, "projectId": jx.pid, "content": wb_content(name), "tags": list(tags)}, **kw))
    assert r.status_code == 201, r.text
    return r.json()


def names(resp):
    return sorted(i["name"] for i in resp.json()["items"])


def test_tag_and_owner_filters(jx):
    jx.default_grant(jx.pid, "workbooks", ("group", jx.gid["analysts"], ["Read"]))
    pub(jx, "Rev", tags=["finance", "Q1"]); pub(jx, "Ops", tags=["ops"]); pub(jx, "Mine", user="carol", tags=["finance"])
    jx.grant("projects", jx.pid, ("user", jx.uid["carol"], ["Read", "Write"]))
    ada = jx.as_("ada")
    assert names(ada.get(S + "/workbooks?tag=finance")) == ["Mine", "Rev"]
    assert names(ada.get(S + "/workbooks?tag=FINANCE")) == ["Mine", "Rev"]                         # case-insensitive
    assert names(ada.get(S + "/workbooks?tag=finance&tag=q1")) == ["Rev"]                          # repeated tag = all of them
    assert names(ada.get(S + "/workbooks?tag=nothing")) == []
    assert names(ada.get(S + "/workbooks?ownerId=%d" % jx.uid["carol"])) == ["Mine"]
    assert ada.get(S + "/workbooks?ownerId=abc").status_code == 422
    assert ada.get(S + "/workbooks?tag=finance").json()["total"] == 2


def test_tag_catalogue_counts_only_readable_items(jx):
    pub(jx, "A", tags=["finance", "q1"]); pub(jx, "B", tags=["finance"]); pub(jx, "C", tags=["secret"])
    jx.default_grant(jx.pid, "workbooks")                                                         # nothing for analysts
    tags = jx.as_("ada").get(S + "/tags?type=workbook").json()
    assert tags[0] == {"tag": "finance", "count": 2} and {t["tag"] for t in tags} == {"finance", "q1", "secret"}
    assert jx.as_("lee").get(S + "/tags?type=workbook").json() == []                               # lee can read none of them
    assert jx.as_("ada").get(S + "/tags?type=bogus").status_code == 422
    assert jx.as_("ada").get(S + "/tags").status_code == 200                                       # default type: workbook


def test_datasource_certified_filter(jx):
    pub_ds = lambda n: jx.as_("ada").post(S + "/datasources/publish", json={"name": n, "projectId": jx.pid, "content": {"name": n}}).json()
    a, b = pub_ds("A"), pub_ds("B")
    jx.as_("ada").post("%s/datasources/%d/certify" % (S, b["id"]), json={"certified": True})
    assert [i["name"] for i in jx.as_("ada").get(S + "/datasources?certified=true").json()["items"]] == ["B"]
    assert sorted(i["name"] for i in jx.as_("ada").get(S + "/datasources?certified=false").json()["items"]) == ["A", "WH"]


def test_extract_timestamps_are_iso(jx):
    content = {"kind": "duckdb", "connection": {"database": jx.wh}, "table": "sales", "extract": {"enabled": True, "mode": "full"}}
    jx.as_("admin").post(S + "/datasources/publish", json={"name": "WH", "projectId": jx.pid, "connectionType": "duckdb", "content": content, "overwrite": True})
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "extract_refresh", "datasource", jx.ds["id"], {"mode": "full"}, owner_id=jx.uid["admin"])
        sch.run_task_now(db, t.id, jx.site_id, now=dt.datetime(2030, 1, 1)); db.commit()
    Worker(jx.factory, worker_id="t").run_once(now=dt.datetime(2030, 1, 1))
    info = jx.as_("admin").get("%s/datasources/%d" % (S, jx.ds["id"])).json()["extract"]
    parsed = dt.datetime.fromisoformat(info["lastRefreshed"].replace("Z", "+00:00"))
    now = dt.datetime.now(dt.timezone.utc)
    assert abs((now - (parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc))).total_seconds()) < 120
    run = jx.as_("admin").get("%s/datasources/%d/extract-runs" % (S, jx.ds["id"])).json()[0]
    for k in ("started", "finished"):
        assert isinstance(run[k], str)
        dt.datetime.fromisoformat(run[k].replace("Z", "+00:00"))
    assert isinstance(run["seconds"], (int, float))
