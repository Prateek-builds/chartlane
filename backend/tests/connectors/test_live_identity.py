# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""D5, D6, D9, D29, H5 against real servers, through the app's engine path (chartlane.data.run.build_engine + pools).

Skipped when the database is not reachable (env as in test_live_sheet_shapes.py):
  CHARTLANE_TEST_POSTGRES_URL (default postgresql://chartlane:chartlane@localhost:5433/chartlane, superuser: roles are created and dropped here)
  CHARTLANE_TEST_TRINO_URL    (default http://localhost:8080)
  CHARTLANE_TEST_MYSQL_URL    mysql://user:password@host:3306/database
Exasol (D6 on a real Exasol) cannot run on arm64: the same initial-SQL path is exercised on Postgres and MySQL.
"""
import os
import threading
import urllib.parse

import pytest

from chartlane.data import run
from chartlane.identity import ViewerContext

USERS = [ViewerContext(username=n, full_name=n.title()) for n in ("ann", "bob", "cy")]


@pytest.fixture(autouse=True)
def _pools():
    run.close_pools()
    yield
    run.close_pools()


def pg_url():
    return os.environ.get("CHARTLANE_TEST_POSTGRES_URL", "postgresql://chartlane:chartlane@localhost:5433/chartlane")


def pg_parts():
    u = urllib.parse.urlparse(pg_url())
    return {"host": u.hostname, "port": u.port or 5432, "database": (u.path or "/chartlane").lstrip("/"), "user": u.username, "password": u.password or ""}


@pytest.fixture
def pg():
    try:
        import psycopg2
        psycopg2.connect(pg_url(), connect_timeout=2).close()
    except Exception as exc:
        pytest.skip("postgres is not reachable: %s" % str(exc)[:80])
    return pg_parts()


def values(engine_runner):
    cols, rows = engine_runner
    return [r[0] for r in rows]


def _q(ds, viewer, template):
    """Run a query over the data source's custom SQL the way the app does: through the engine's relation. (The custom SQL is
    native SQL of the database and is added after the outer query is rendered; pasting it into the outer DuckDB-syntax
    query would transpile it, e.g. MySQL's @session_variable.)"""
    eng = run.build_engine({}, ds, viewer)
    return eng.execute(template.format(rel=eng.relation))


def custom(ds_id, kind, connection, sql):
    return {"id": ds_id, "kind": kind, "connection": connection, "custom_sql": sql, "dialect": kind}


# ------------------------------------------------------------------- D9 / D6 / H5: initial SQL fills the viewer, pools never mix
def test_postgres_initial_sql_runs_per_viewer_and_pools_never_mix(pg):
    conn = dict(host=pg["host"], port=pg["port"], database=pg["database"], schema="", identity="initial_sql", options={},
                initial_sql="SET app.viewer = '[TableauServerUser]'; SET app.fullname = '[TableauServerUserFull]'")
    from chartlane.connectors import registry
    from chartlane.connectors.secrets import resolve_secret  # noqa: F401
    os.environ["PGTEST_USER"], os.environ["PGTEST_PASSWORD"] = pg["user"], pg["password"]
    conn["secret_ref"] = "env:PGTEST"
    ds = custom("ds_live_pg_init", "postgres", conn, "SELECT current_setting('app.viewer') AS v, current_setting('app.fullname') AS f")
    first = {v.username: _q(ds, v, "SELECT v, f FROM {rel}")[1][0] for v in USERS}
    assert first == {"ann": ["ann", "Ann"], "bob": ["bob", "Bob"], "cy": ["cy", "Cy"]}          # D9: the effect is observed on a real server
    errors, seen = [], []

    def work(viewer):
        try:
            for _ in range(25):
                row = _q(ds, viewer, "SELECT v FROM {rel}")[1][0]
                seen.append((viewer.username, row[0]))
        except Exception as e:      # pragma: no cover
            errors.append(repr(e))

    threads = [threading.Thread(target=work, args=(v,)) for v in USERS * 2]
    [t.start() for t in threads]
    [t.join(60) for t in threads]
    assert not errors and len(seen) == 150
    assert all(u == got for u, got in seen)                                                       # H5: never another viewer's identity


def test_postgres_cannot_run_without_a_viewer_when_the_source_asks_for_one(pg):
    from chartlane.connectors.pools import IdentityRequired
    conn = dict(host=pg["host"], port=pg["port"], database=pg["database"], identity="initial_sql", options={}, initial_sql="SET app.viewer = '[TableauServerUser]'", secret_ref="env:PGTEST")
    os.environ["PGTEST_USER"], os.environ["PGTEST_PASSWORD"] = pg["user"], pg["password"]
    ds = custom("ds_live_pg_nov", "postgres", conn, "SELECT 1 AS x")
    with pytest.raises(IdentityRequired):
        _q(ds, None, "SELECT x FROM {rel}")


# ------------------------------------------------------------------- D29: every viewer connects with their own database role
def test_postgres_prompt_credentials_each_viewer_is_their_own_database_role(pg, tmp_path, monkeypatch):
    import psycopg2
    admin = psycopg2.connect(pg_url())
    admin.autocommit = True
    cur = admin.cursor()
    roles = {"live_ann": "pw-ann-1", "live_bob": "pw-bob-1"}
    for r, pw in roles.items():
        cur.execute("DROP ROLE IF EXISTS %s" % r)
        cur.execute("CREATE ROLE %s LOGIN PASSWORD '%s'" % (r, pw))
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "s.db"))
    monkeypatch.setenv("CHARTLANE_SECRET", "k" * 40)
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    from chartlane.server import bootstrap
    from chartlane.connectors import viewer_credentials as vc
    from chartlane.connectors.viewer_credentials import CredentialsRequired
    bootstrap.reset_factories()
    try:
        ds = custom("ds_live_pg_prompt", "postgres", {"host": pg["host"], "port": pg["port"], "database": pg["database"], "identity": "none", "options": {}, "credentials": "prompt"}, "SELECT current_user AS u")
        ann, bob = USERS[0], USERS[1]
        with pytest.raises(CredentialsRequired):
            _q(ds, ann, "SELECT u FROM {rel}")
        with bootstrap.get_session_factory()() as db:
            vc.store_viewer_credentials(db, "ds_live_pg_prompt", ann, "live_ann", roles["live_ann"])
            vc.store_viewer_credentials(db, "ds_live_pg_prompt", bob, "live_bob", roles["live_bob"])
        got = {v.username: _q(ds, v, "SELECT u FROM {rel}")[1][0][0] for v in (ann, bob)}
        assert got == {"ann": "live_ann", "bob": "live_bob"}
        with bootstrap.get_session_factory()() as db:
            vc.store_viewer_credentials(db, "ds_live_pg_prompt", ann, "live_ann", "WRONG-PASSWORD")
        from chartlane.connectors.messages import friendly_error
        with pytest.raises(Exception) as e:
            _q(ds, ann, "SELECT u FROM {rel}")
        text = friendly_error(e.value, "postgres", pg["host"], pg["database"])
        assert "user name or password is incorrect" in text and "WRONG-PASSWORD" not in text
        assert _q(ds, bob, "SELECT u FROM {rel}")[1][0][0] == "live_bob"      # bob unaffected
    finally:
        bootstrap.reset_factories()
        for r in roles:
            cur.execute("DROP ROLE IF EXISTS %s" % r)
        admin.close()


# ------------------------------------------------------------------- D5: Trino impersonation per query
def test_trino_impersonation_every_query_runs_as_that_viewer(tmp_path):
    from chartlane.connectors import trino_conn  # noqa: F401
    url = os.environ.get("CHARTLANE_TEST_TRINO_URL", "http://localhost:8080")
    try:
        import urllib.request
        urllib.request.urlopen(url + "/v1/info", timeout=2).read()
    except Exception as exc:
        pytest.skip("trino is not reachable: %s" % str(exc)[:80])
    u = urllib.parse.urlparse(url)
    conn = {"host": u.hostname, "port": u.port or 8080, "database": "tpch", "schema": "tiny", "identity": "impersonate", "options": {"http_scheme": u.scheme or "http"}}
    ds = custom("ds_live_trino_imp", "trino", conn, "SELECT current_user AS u")
    got = {v.username: _q(ds, v, "SELECT u FROM {rel}")[1][0][0] for v in USERS}
    assert got == {"ann": "ann", "bob": "bob", "cy": "cy"}
    seen, errors = [], []

    def work(viewer):
        try:
            for _ in range(10):
                seen.append((viewer.username, _q(ds, viewer, "SELECT u FROM {rel}")[1][0][0]))
        except Exception as e:      # pragma: no cover
            errors.append(repr(e))

    threads = [threading.Thread(target=work, args=(v,)) for v in USERS * 2]
    [t.start() for t in threads]
    [t.join(60) for t in threads]
    assert not errors and len(seen) == 60 and all(a == b for a, b in seen)
    from chartlane.connectors.pools import IdentityRequired
    with pytest.raises(IdentityRequired):
        _q(ds, None, "SELECT u FROM {rel}")


# ------------------------------------------------------------------- D9 on MySQL
def test_mysql_initial_sql_per_viewer():
    if not os.environ.get("CHARTLANE_TEST_MYSQL_URL"):
        pytest.skip("CHARTLANE_TEST_MYSQL_URL is not set")
    u = urllib.parse.urlparse(os.environ["CHARTLANE_TEST_MYSQL_URL"])
    os.environ["MYTEST_USER"], os.environ["MYTEST_PASSWORD"] = u.username or "", u.password or ""
    conn = {"host": u.hostname, "port": u.port or 3306, "database": (u.path or "/").lstrip("/"), "identity": "initial_sql", "options": {}, "secret_ref": "env:MYTEST",
            "initial_sql": "SET @viewer = '[TableauServerUser]'"}
    ds = custom("ds_live_mysql_init", "mysql", conn, "SELECT @viewer AS v")
    try:
        got = {v.username: _q(ds, v, "SELECT v FROM {rel}")[1][0][0] for v in USERS}
    except Exception as exc:
        if "connect" in str(exc).lower():
            pytest.skip("mysql is not reachable: %s" % str(exc)[:80])
        raise
    assert got == {"ann": "ann", "bob": "bob", "cy": "cy"}
