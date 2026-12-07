# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import time

import pytest

from chartlane.connectors import trino_conn
from chartlane.connectors.base import ConnectionSpec, ConnectorError, QueryCancelled, QueryTimeout
from chartlane.connectors.pools import IdentityRequired
from chartlane.connectors.registry import create_connector
from chartlane.identity import ViewerContext

ANN = ViewerContext(username="ann.lee", full_name="Ann Lee")


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = None
        self.cancelled = False

    def execute(self, sql):
        self.conn.log.append(sql)
        if self.conn.delay:
            end = time.time() + self.conn.delay
            while time.time() < end and not self.cancelled:
                time.sleep(0.01)
            if self.cancelled:
                raise RuntimeError("query cancelled")
        self.description = [("a", "integer", None, None, None, None, True), ("b", "varchar", None, None, None, None, True)]
        return self

    def fetchall(self):
        if "information_schema" in self.conn.log[-1].lower():
            return [("orders", "id", "bigint"), ("orders", "name", "varchar")]
        return [(1, "x"), (2, None)]

    def cancel(self):
        self.cancelled = True


class FakeConn:
    def __init__(self, delay=0.0):
        self.log = []
        self.delay = delay
        self.closed = False
        self.cursors = []

    def cursor(self):
        c = FakeCursor(self)
        self.cursors.append(c)
        return c

    def close(self):
        self.closed = True


@pytest.fixture
def captured(monkeypatch):
    calls = []
    holder = {"delay": 0.0}

    def fake_connect(**kw):
        calls.append(kw)
        conn = FakeConn(holder["delay"])
        holder["conn"] = conn
        return conn

    monkeypatch.setattr(trino_conn.dbapi, "connect", fake_connect)
    monkeypatch.setenv("TR_USER", "svc-chartlane")
    monkeypatch.setenv("TR_PASSWORD", "svc-pw")
    return calls, holder


SPEC = ConnectionSpec(kind="trino", host="trino.example", port=8443, database="hive", schema="sales",
                      secret_ref="env:TR", identity="impersonate", options={"http_scheme": "https"})


def test_impersonation_sets_viewer_as_user_and_service_auth(captured):
    calls, _ = captured
    c = create_connector(SPEC, viewer=ANN)
    c.connect()
    kw = calls[0]
    assert kw["user"] == "ann.lee"
    assert kw["host"] == "trino.example" and kw["port"] == 8443 and kw["catalog"] == "hive" and kw["schema"] == "sales"
    assert kw["http_scheme"] == "https"
    auth = kw["auth"]
    assert type(auth).__name__ == "BasicAuthentication"
    assert auth._username == "svc-chartlane" and auth._password == "svc-pw"
    assert "svc-chartlane" != kw["user"]


def test_impersonation_without_viewer_never_connects(captured):
    calls, _ = captured
    with pytest.raises(IdentityRequired):
        create_connector(SPEC, viewer=None).connect()
    with pytest.raises(IdentityRequired):
        c = create_connector(SPEC, viewer=ViewerContext(username=""))
        c.connect()
    assert calls == []


def test_each_viewer_gets_its_own_user(captured):
    calls, _ = captured
    for v in (ANN, ViewerContext(username="bob")):
        c = create_connector(SPEC, viewer=v)
        c.connect()
        c.close()
    assert [k["user"] for k in calls] == ["ann.lee", "bob"]


def test_identity_none_uses_service_account_as_user(captured):
    calls, _ = captured
    spec = ConnectionSpec(kind="trino", host="h", port=8080, database="tpch", schema="tiny", secret_ref="env:TR")
    c = create_connector(spec)
    c.connect()
    assert calls[0]["user"] == "svc-chartlane"


def test_execute_returns_result_with_types(captured):
    c = create_connector(SPEC, viewer=ANN)
    c.connect()
    res = c.execute("SELECT a, b FROM t")
    assert res.columns == ["a", "b"] and res.rows == [[1, "x"], [2, None]]
    assert res.types == ["integer", "string"]
    assert c.dialect == "trino"


def test_execute_before_connect_connects_lazily_and_close(captured):
    calls, holder = captured
    c = create_connector(SPEC, viewer=ANN)
    c.execute("SELECT 1")
    assert len(calls) == 1
    c.close()
    assert c.closed and holder["conn"].closed


def test_timeout_cancels_and_raises(captured):
    _, holder = captured
    holder["delay"] = 2.0
    c = create_connector(SPEC, viewer=ANN)
    t0 = time.time()
    with pytest.raises(QueryTimeout):
        c.execute("SELECT 1", timeout=0.1)
    assert time.time() - t0 < 1.5
    assert holder["conn"].cursors[0].cancelled


def test_explicit_cancel_raises_cancelled(captured):
    import threading
    _, holder = captured
    holder["delay"] = 2.0
    c = create_connector(SPEC, viewer=ANN)
    c.connect()
    threading.Timer(0.1, c.cancel).start()
    with pytest.raises(QueryCancelled):
        c.execute("SELECT 1")


def test_tables_lists_via_information_schema(captured):
    _, holder = captured
    c = create_connector(SPEC, viewer=ANN)
    c.connect()
    infos = c.tables("sales")
    assert infos[0].name == "orders" and infos[0].schema == "sales"
    assert infos[0].columns == [("id", "integer"), ("name", "string")]
    log = " ".join(holder["conn"].log).lower()
    assert "information_schema.columns" in log and "'sales'" in log


def test_user_without_password_is_sent_as_x_trino_user_over_plain_http(monkeypatch):
    """An unauthenticated (http) Trino has no passwords: a stored user alone is just the X-Trino-User, never basic auth over TLS."""
    calls = []
    monkeypatch.setattr(trino_conn.dbapi, "connect", lambda **kw: (calls.append(kw), FakeConn())[1])
    monkeypatch.setenv("TRNP_USER", "svc")
    monkeypatch.setenv("TRNP_PASSWORD", "")
    spec = ConnectionSpec(kind="trino", host="h", port=8080, database="tpch", schema="tiny", secret_ref="env:TRNP")
    create_connector(spec).connect()
    kw = calls[0]
    assert kw["user"] == "svc" and kw["auth"] is None and kw.get("http_scheme") in (None, "http")
