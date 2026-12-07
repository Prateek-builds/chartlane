# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.connectors import pool_versions as pv
from chartlane.connectors.fake import FakeConnector
from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "v.db"))
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_SECRET", "k" * 40)
    monkeypatch.setenv("CHARTLANE_POOL_VERSION_TTL", "0")
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    yield bootstrap
    bootstrap.reset_factories()


def test_bump_and_current(server):
    assert pv.current_version("ds_a") == 0
    with server.get_session_factory()() as db:
        assert pv.bump(db, "ds_a") == 1
        assert pv.bump(db, "ds_a") == 2
        assert pv.bump(db, "ds_b") == 1
        db.commit()
    assert pv.current_version("ds_a") == 2 and pv.current_version("ds_b") == 1 and pv.current_version("ds_c") == 0


def test_cache_ttl(server, monkeypatch):
    monkeypatch.setenv("CHARTLANE_POOL_VERSION_TTL", "3600")
    pv._CACHE.clear() if hasattr(pv, "_CACHE") else None
    assert pv.current_version("ds_t") == 0
    with server.get_session_factory()() as db:
        pv.bump(db, "ds_t")          # bump clears this process's cache entry
        db.commit()
    assert pv.current_version("ds_t") == 1
    import sqlalchemy as sa
    with server.get_session_factory()() as db:        # a bump from "another pod": raw SQL, bypasses our cache
        db.execute(sa.text("UPDATE datasource_versions SET version = 9 WHERE key = 'ds_t'"))
        db.commit()
    assert pv.current_version("ds_t") == 1            # still cached
    assert pv.current_version("ds_t", ttl=0) == 9     # explicit ttl 0 re-reads


def test_database_error_never_raises(server, monkeypatch):
    assert pv.current_version("ds_e") == 0
    monkeypatch.setattr(server, "get_session_factory", lambda: (_ for _ in ()).throw(RuntimeError("db down")))
    assert pv.current_version("ds_e", ttl=0) in (0, 1, 2)


def test_get_pools_rebuilds_when_another_pod_bumps(server):
    from chartlane.connectors import registry
    from chartlane.data import run
    registry.register("vfake", lambda spec, credentials, viewer: FakeConnector(viewer=viewer))
    run.close_pools()
    ds = {"id": "ds_ver_1", "kind": "vfake", "connection": {}, "table": "t"}
    p1 = run.get_pools(ds)
    assert run.get_pools(ds) is p1
    import sqlalchemy as sa
    with server.get_session_factory()() as db:
        pv.bump(db, "ds_ver_1")      # what another pod does after a credential change
        db.commit()
    p2 = run.get_pools(ds)
    assert p2 is not p1
    with pytest.raises(Exception):
        p1.run(None, "SELECT 1")     # old pools were closed
    assert run.get_pools(ds) is p2
    other = run.get_pools({"id": "ds_other", "kind": "vfake", "connection": {}, "table": "t"})
    assert other is not p2
    run.close_pools()


def test_credential_changes_bump_the_version(server):
    from chartlane.connectors import viewer_credentials as vc
    from chartlane.identity import ViewerContext
    viewer = ViewerContext(username="ann", full_name="Ann")
    before = pv.current_version("ds_cred_1", ttl=0)
    with server.get_session_factory()() as db:
        vc.store_viewer_credentials(db, "ds_cred_1", viewer, "u", "p")
    after_store = pv.current_version("ds_cred_1", ttl=0)
    assert after_store == before + 1
    with server.get_session_factory()() as db:
        vc.delete_viewer_credentials(db, "ds_cred_1", "ann")
    assert pv.current_version("ds_cred_1", ttl=0) == after_store + 1


def test_published_revision_bumps(api, tmp_path):
    import duckdb
    p = str(tmp_path / "w.duckdb")
    duckdb.connect(p).execute("CREATE TABLE orders AS SELECT 1 AS id").close() if False else duckdb.connect(p).execute("CREATE TABLE orders AS SELECT 1 AS id")
    pid = api.project("P")
    content = {"kind": "duckdb", "connection": {"database": p, "secret_ref": "", "identity": "none", "initial_sql": "", "options": {}}, "table": "orders", "mode": "live", "filters": [], "parameters": []}
    did = api.as_("admin").post("/api/server/datasources/publish", json={"name": "V", "projectId": pid, "content": content, "connectionType": "duckdb"}).json()["id"]
    d = api.as_("admin").get("/api/connect/published/%s" % did).json()["draft"]
    before = pv.current_version("published-%s" % did, ttl=0)
    assert api.as_("admin").post("/api/connect/published/%s/revision" % did, json={"draft": d, "comment": "x"}).status_code == 200
    assert pv.current_version("published-%s" % did, ttl=0) == before + 1
