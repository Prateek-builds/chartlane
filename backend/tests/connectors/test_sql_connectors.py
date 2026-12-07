# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import threading
import time

import pytest

from chartlane.connectors import duckdb_conn, mysql_conn, postgres_conn
from chartlane.connectors.base import ConnectionSpec, QueryCancelled, QueryTimeout
from chartlane.connectors.registry import create_connector
from chartlane.identity import ViewerContext

ANN = ViewerContext(username="ann", full_name="Ann A")


def test_duckdb_connector_real(tmp_path):
    spec = ConnectionSpec(kind="duckdb", database=str(tmp_path / "x.duckdb"))
    c = create_connector(spec)
    c.connect()
    c.execute("CREATE TABLE t AS SELECT 1 AS id, 'a' AS name, DATE '2024-01-02' AS d, 1.5 AS x")
    res = c.execute("SELECT * FROM t")
    assert res.columns == ["id", "name", "d", "x"]
    assert res.types == ["integer", "string", "date", "real"]
    assert res.rows[0][0] == 1
    infos = c.tables()
    assert infos[0].name == "t" and ("id", "integer") in infos[0].columns
    assert c.dialect == "duckdb"
    c.close()
    assert c.closed


def test_duckdb_memory_timeout_and_cancel():
    c = create_connector(ConnectionSpec(kind="duckdb", database=":memory:"))
    c.connect()
    with pytest.raises(QueryTimeout):
        c.execute("SELECT count(*) FROM range(5000000000)", timeout=0.2)
    c.connect()
    threading.Timer(0.2, c.cancel).start()
    with pytest.raises(QueryCancelled):
        c.execute("SELECT count(*) FROM range(5000000000)")


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = [("a", 3, None, None, None, None, 1), ("b", 253, None, None, None, None, 1)]

    def execute(self, sql, *a):
        self.conn.log.append(sql)
        end = time.time() + self.conn.delay
        while time.time() < end and not self.conn.cancelled:
            time.sleep(0.01)
        if self.conn.cancelled:
            raise RuntimeError("cancelled")

    def fetchall(self):
        if "information_schema" in self.conn.log[-1].lower():
            return [("orders", "id", "int"), ("orders", "name", "varchar")]
        return [(1, "x")]

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        pass


class FakeDb:
    def __init__(self, kw, delay=0.0):
        self.kw, self.log, self.delay, self.cancelled, self.closed = kw, [], delay, False, False

    def cursor(self, *a, **k):
        return FakeCursor(self)

    def cancel(self):  # psycopg2
        self.cancelled = True

    def kill_query(self):  # helper name the connector may use for mysql; not required
        self.cancelled = True

    def commit(self):
        pass

    def close(self):
        self.closed = True

    def set_session(self, **k):
        pass


@pytest.fixture
def fakes(monkeypatch):
    made, state = [], {"delay": 0.0}

    def connect(*a, **kw):
        d = FakeDb(kw, state["delay"])
        made.append(d)
        return d

    monkeypatch.setattr(mysql_conn.pymysql, "connect", connect)
    monkeypatch.setattr(postgres_conn.psycopg2, "connect", connect)
    monkeypatch.setenv("DB_USER", "svc")
    monkeypatch.setenv("DB_PASSWORD", "pw")
    return made, state


@pytest.mark.parametrize("kind,port", [("mysql", 3306), ("postgres", 5432)])
def test_connects_with_credentials_and_queries(fakes, kind, port):
    made, _ = fakes
    spec = ConnectionSpec(kind=kind, host="db.example", port=port, database="sales", secret_ref="env:DB")
    c = create_connector(spec)
    res = c.execute("SELECT 1")
    kw = made[0].kw
    assert kw.get("user") == "svc" and kw.get("password") == "pw"
    assert kw.get("host") == "db.example" and kw.get("port") == port
    assert kw.get("database", kw.get("dbname")) == "sales"
    assert res.columns == ["a", "b"] and res.rows == [[1, "x"]]
    assert c.dialect == kind
    infos = c.tables("sales")
    assert infos[0].name == "orders" and infos[0].columns[0][0] == "id"
    c.close()
    assert made[0].closed and c.closed


@pytest.mark.parametrize("kind", ["mysql", "postgres"])
def test_initial_sql_identity_via_pool(fakes, kind):
    from chartlane.connectors.pools import ViewerPools
    made, _ = fakes
    spec = ConnectionSpec(kind=kind, host="h", port=1, database="d", secret_ref="env:DB", identity="initial_sql",
                          initial_sql="SET app.user = '[TableauServerUser]'")
    pools = ViewerPools(spec, lambda s, v: create_connector(s, viewer=v))
    pools.run(ANN, "SELECT 1")
    assert made[0].log[0] == "SET app.user = 'ann'"
    assert made[0].log[1] == "SELECT 1"


@pytest.mark.parametrize("kind", ["mysql", "postgres"])
def test_timeout_cancels(fakes, kind):
    made, state = fakes
    state["delay"] = 2.0
    c = create_connector(ConnectionSpec(kind=kind, host="h", port=1, database="d", secret_ref="env:DB"))
    t0 = time.time()
    with pytest.raises(QueryTimeout):
        c.execute("SELECT 1", timeout=0.1)
    assert time.time() - t0 < 1.5


def test_postgres_statement_without_a_result_set_returns_no_rows(monkeypatch):
    """Initial SQL such as `SET app.viewer = 'x'` has no result set: psycopg2's fetchall() would raise 'no results to fetch'."""
    from chartlane.connectors import postgres_conn

    class Cur:
        description = None

        def execute(self, sql):
            self.sql = sql

        def fetchall(self):
            raise RuntimeError("no results to fetch")

        def close(self):
            pass

    class Con:
        autocommit = False
        closed = 0

        def cursor(self):
            return Cur()

        def close(self):
            pass

    monkeypatch.setattr(postgres_conn.psycopg2, "connect", lambda **kw: Con())
    from chartlane.connectors.base import ConnectionSpec
    from chartlane.connectors.registry import create_connector
    conn = create_connector(ConnectionSpec(kind="postgres", host="h", port=5432, database="d"))
    res = conn.execute("SET app.viewer = 'ann'")
    assert res.columns == [] and res.rows == []
