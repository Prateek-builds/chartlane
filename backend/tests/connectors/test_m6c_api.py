# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import duckdb
import pytest

from tests.server.conftest import api, db  # noqa: F401
from chartlane.connectors import viewer_credentials  # noqa: F401  (registers the table before the api fixture builds the DB)


@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10.5),(2,'West',20.0),(3,'East',5.25),(4,'North',7.0)) v(id,region,sales)")
    con.close()
    return p


def ds_for(c, dbfile, name="Ex"):
    return c.post("/api/connect/datasources", json={"name": name, "connection": {"kind": "duckdb", "database": dbfile}, "table": "orders"}).json()["datasource"]


def parquet_rows(tmp_path, ds_id):
    path = tmp_path / "home" / "extracts" / ds_id / "extract.parquet"
    found = list((tmp_path / "home" / "extracts").rglob("*.parquet"))
    assert found, "no extract written"
    return duckdb.connect().execute("SELECT * FROM read_parquet('%s') ORDER BY 1" % found[0]).fetchall()


def test_extract_with_options(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    c = api.as_("carol")
    ds = ds_for(c, dbfile)
    opts = {"filters": [{"field": "region", "op": "in", "values": ["East", "West"]}], "hideUnused": True, "usedFields": ["region", "sales"],
            "aggregate": {"enabled": True, "dimensions": ["region"], "measures": {"sales": "SUM"}}}
    r = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": "", "options": opts})
    assert r.status_code == 200, r.text
    assert r.json()["run"]["status"] == "success" and r.json()["run"]["rows"] == 2
    assert parquet_rows(tmp_path, ds["id"]) == [("East", 15.75), ("West", 20.0)]
    top = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": "", "options": {"rowLimit": 2}})
    assert top.json()["run"]["rows"] == 2
    bad = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": "", "options": {"filters": [{"field": "ghost", "op": "in", "values": [1]}]}})
    assert bad.status_code == 400 and "ghost" in bad.json()["detail"]


def test_extract_from_file_refresh_and_append(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    c = api.as_("carol")
    ds = ds_for(c, dbfile)
    c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": ""})
    files = {"file": ("more.csv", b"id,region,sales\n9,South,1.5\n", "text/csv")}
    r = c.post("/api/connect/extract/file", data={"datasource_id": ds["id"], "action": "append"}, files=files)
    assert r.status_code == 200, r.text
    assert r.json()["run"]["status"] == "success" and r.json()["run"]["rows"] == 5 and r.json()["run"]["rowsAdded"] == 1
    r = c.post("/api/connect/extract/file", data={"datasource_id": ds["id"], "action": "refresh"}, files={"file": ("n.csv", b"id,region,sales\n1,X,2.0\n", "text/csv")})
    assert r.json()["run"]["rows"] == 1 and r.json()["run"]["mode"] == "file_refresh"
    assert c.post("/api/connect/extract/file", data={"datasource_id": ds["id"], "action": "explode"}, files=files).status_code == 400
    bad = c.post("/api/connect/extract/file", data={"datasource_id": ds["id"], "action": "append"}, files={"file": ("bad.csv", b"zzz\n1\n", "text/csv")})
    assert bad.status_code == 200 and bad.json()["run"]["status"] == "failed"
    assert api.as_("erin").post("/api/connect/extract/file", data={"datasource_id": ds["id"], "action": "append"}, files=files).status_code == 403


def publish_ds(api, dbfile, name="Pub", user="admin"):
    pid = api.project("PubProj")
    api.grant("projects", pid, ("user", api.uid["carol"], ["Read", "Write"]))
    content = {"kind": "duckdb", "connection": {"database": dbfile, "secret_ref": "", "identity": "none", "initial_sql": "", "options": {}}, "table": "orders", "mode": "live", "filters": [], "parameters": []}
    r = api.as_("admin").post("/api/server/datasources/publish", json={"name": name, "projectId": pid, "content": content, "connectionType": "duckdb"})
    assert r.status_code == 201, r.text
    return r.json()["id"], pid


def test_published_edit_new_revision(api, dbfile):
    did, pid = publish_ds(api, dbfile)
    admin = api.as_("admin")
    d = admin.get("/api/connect/published/%s" % did).json()["draft"]
    assert d["name"] == "Pub" and d["projectId"] == pid and d["revision"] == 1 and d["kind"] == "duckdb"
    assert d["connection"]["database"] == dbfile and d["table"] == "orders" and d["connection"]["hasCredentials"] is False
    assert "secret_ref" not in json.dumps(d) and "password" not in json.dumps(d)
    d["filters"] = [{"field": "region", "op": "in", "values": ["East"]}]
    d["customSql"] = ""
    r = admin.post("/api/connect/published/%s/revision" % did, json={"draft": d, "comment": "add filter"})
    assert r.status_code == 200, r.text
    assert r.json() == {"id": did, "revision": 2}
    revs = admin.get("/api/server/datasources/%s/revisions" % did).json()
    assert [x["number"] for x in revs][:2] == [2, 1] and revs[0]["comment"] == "add filter"
    again = admin.get("/api/connect/published/%s" % did).json()["draft"]
    assert again["revision"] == 2 and again["filters"][0]["field"] == "region"


def test_published_edit_credentials_kept_or_replaced(api, dbfile):
    did, pid = publish_ds(api, dbfile)
    admin = api.as_("admin")
    d = admin.get("/api/connect/published/%s" % did).json()["draft"]
    d["connection"]["user"], d["connection"]["password"] = "svc", "NEW-SECRET-PW"
    r = admin.post("/api/connect/published/%s/revision" % did, json={"draft": d, "comment": "creds"})
    assert r.status_code == 200 and "NEW-SECRET-PW" not in r.text
    got = admin.get("/api/connect/published/%s" % did)
    assert got.json()["draft"]["connection"]["hasCredentials"] is True and "NEW-SECRET-PW" not in got.text
    content = admin.get("/api/server/datasources/%s/content" % did).json()
    ref = content["connection"]["secret_ref"]
    assert ref.startswith("store:")
    from chartlane.connectors.secrets import resolve_secret
    assert resolve_secret(ref) == {"user": "svc", "password": "NEW-SECRET-PW"}
    d2 = admin.get("/api/connect/published/%s" % did).json()["draft"]
    d2["table"] = "orders"
    admin.post("/api/connect/published/%s/revision" % did, json={"draft": d2, "comment": "keep creds"})
    assert admin.get("/api/server/datasources/%s/content" % did).json()["connection"]["secret_ref"] == ref


def test_published_edit_permissions_and_new_publish(api, dbfile):
    did, pid = publish_ds(api, dbfile)
    d = api.as_("admin").get("/api/connect/published/%s" % did).json()["draft"]
    assert api.as_("vic").get("/api/connect/published/%s" % did).status_code in (403, 404)
    assert api.as_("vic").post("/api/connect/published/%s/revision" % did, json={"draft": d, "comment": ""}).status_code in (403, 404)
    assert api.as_("admin").get("/api/connect/published/99999").status_code == 404
    r = api.as_("admin").post("/api/connect/published", json={"draft": d, "projectId": pid, "name": "Brand New", "comment": "first"})
    assert r.status_code == 200 or r.status_code == 201, r.text
    assert r.json()["revision"] == 1 and r.json()["id"] != did
    dup = api.as_("admin").post("/api/connect/published", json={"draft": d, "projectId": pid, "name": "Brand New", "comment": ""})
    assert dup.status_code == 409


def test_viewer_credentials_per_viewer(api, monkeypatch):
    from chartlane.connectors import registry
    from chartlane.connectors.fake import FakeConnector
    from chartlane.connectors.pools import IdentityRequired
    from chartlane.connectors.viewer_credentials import CredentialsRequired
    from chartlane.data import run
    from chartlane.identity import ViewerContext
    seen = []

    def factory(spec, credentials, viewer):
        seen.append((viewer.username if viewer else None, dict(credentials)))
        return FakeConnector(viewer=viewer)

    registry.register("credcheck", factory)
    run.close_pools()
    ds = {"id": "ds_prompt_1", "kind": "credcheck", "connection": {"credentials": "prompt"}, "table": "t", "dialect": "duckdb"}
    ann, bob = ViewerContext(username="ann", full_name="Ann"), ViewerContext(username="bob", full_name="Bob")

    def execute(viewer):
        return run.build_engine({}, ds, viewer).execute("SELECT 1")

    with pytest.raises(CredentialsRequired):
        execute(ann)
    assert issubclass(CredentialsRequired, IdentityRequired) and "ds_prompt_1" in str(CredentialsRequired("credentials_required: ds_prompt_1"))
    with pytest.raises(CredentialsRequired):
        execute(None)
    assert seen == []                                           # nothing connected without credentials
    c_ann = api.as_("ada")                                       # sign in as a viewer user via HTTP
    assert api.as_("vic").get("/api/connect/credentials/ds_prompt_1").json() == {"hasCredentials": False}
    assert api.as_("vic").put("/api/connect/credentials/ds_prompt_1", json={"user": "vu", "password": "vpw"}).status_code == 204
    assert api.as_("vic").get("/api/connect/credentials/ds_prompt_1").json() == {"hasCredentials": True}
    assert api.as_("erin").get("/api/connect/credentials/ds_prompt_1").json() == {"hasCredentials": False}
    vic = ViewerContext(username="vic", full_name="Vic")
    execute(vic)
    assert seen[-1] == ("vic", {"user": "vu", "password": "vpw"})
    with pytest.raises(CredentialsRequired):
        execute(ViewerContext(username="erin", full_name="Erin"))
    assert api.anon().put("/api/connect/credentials/ds_prompt_1", json={"user": "x", "password": "y"}).status_code in (200, 204, 401)
    assert api.as_("vic").delete("/api/connect/credentials/ds_prompt_1").status_code == 204
    with pytest.raises(CredentialsRequired):
        execute(vic)
    run.close_pools()


def test_embedded_credentials_unchanged(api, monkeypatch):
    from chartlane.connectors import registry
    from chartlane.connectors.fake import FakeConnector
    from chartlane.data import run
    from chartlane.identity import ViewerContext
    got = []
    registry.register("credcheck2", lambda spec, credentials, viewer: (got.append(dict(credentials)), FakeConnector(viewer=viewer))[1])
    run.close_pools()
    ds = {"id": "ds_emb", "kind": "credcheck2", "connection": {}, "table": "t", "dialect": "duckdb"}
    run.build_engine({}, ds, ViewerContext(username="ann", full_name="A")).execute("SELECT 1")
    assert got == [{}]
    run.close_pools()
