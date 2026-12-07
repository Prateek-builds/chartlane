# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import threading
import time

import pytest

from chartlane.connectors import exasol_conn
from chartlane.connectors.base import ConnectionSpec, QueryCancelled, QueryTimeout
from chartlane.connectors.pools import ViewerPools
from chartlane.connectors.registry import create_connector
from chartlane.identity import ViewerContext


class FakeStmt:
    def __init__(self, cols, rows):
        self._cols, self._rows = cols, rows

    def columns(self):
        return self._cols

    def fetchall(self):
        return self._rows

    def __iter__(self):
        return iter(self._rows)


class FakeExa:
    def __init__(self, kw, delay=0.0):
        self.kw, self.log, self.closed, self.aborted, self.delay = kw, [], False, False, delay

    def execute(self, sql, *a, **k):
        self.log.append(sql)
        end = time.time() + self.delay
        while time.time() < end and not self.aborted:
            time.sleep(0.01)
        if self.aborted:
            raise RuntimeError("aborted")
        if "EXA_ALL_COLUMNS" in sql.upper():
            return FakeStmt({}, [("ORDERS", "ID", "DECIMAL(18,0)"), ("ORDERS", "NAME", "VARCHAR(20) UTF8")])
        return FakeStmt({"A": {"type": "DECIMAL", "precision": 18, "scale": 0}, "B": {"type": "VARCHAR"}}, [(1, "x")])

    def abort_query(self):
        self.aborted = True

    def close(self):
        self.closed = True


@pytest.fixture
def exa(monkeypatch):
    made = []
    state = {"delay": 0.0}

    def fake_connect(**kw):
        e = FakeExa(kw, state["delay"])
        made.append(e)
        return e

    monkeypatch.setattr(exasol_conn.pyexasol, "connect", fake_connect)
    monkeypatch.setenv("EX_USER", "svc")
    monkeypatch.setenv("EX_PASSWORD", "pw")
    return made, state


SPEC = ConnectionSpec(kind="exasol", host="exa.example", port=8563, schema="SALES", secret_ref="env:EX",
                      identity="initial_sql", initial_sql="EXECUTE SCRIPT SEC.REGISTER_SESSION('[TableauServerUser]')")


def test_connects_with_service_credentials(exa):
    made, _ = exa
    c = create_connector(SPEC, viewer=ViewerContext(username="ann"))
    c.connect()
    kw = made[0].kw
    assert kw["dsn"] == "exa.example:8563" and kw["user"] == "svc" and kw["password"] == "pw" and kw["schema"] == "SALES"
    assert c.dialect == "exasol"


def test_execute_maps_columns_and_types(exa):
    c = create_connector(SPEC, viewer=ViewerContext(username="ann"))
    res = c.execute("SELECT 1")
    assert res.columns == ["A", "B"] and res.types == ["integer", "string"] and res.rows == [[1, "x"]]


def test_pool_runs_initial_sql_per_viewer_on_exasol(exa):
    made, _ = exa
    pools = ViewerPools(SPEC, lambda s, v: create_connector(s, viewer=v))
    pools.run(ViewerContext(username="ann"), "SELECT 1")
    pools.run(ViewerContext(username="bob"), "SELECT 2")
    assert len(made) == 2
    assert made[0].log == ["EXECUTE SCRIPT SEC.REGISTER_SESSION('ann')", "SELECT 1"]
    assert made[1].log == ["EXECUTE SCRIPT SEC.REGISTER_SESSION('bob')", "SELECT 2"]


def test_timeout_and_cancel_abort_query(exa):
    made, state = exa
    state["delay"] = 2.0
    c = create_connector(SPEC, viewer=ViewerContext(username="ann"))
    with pytest.raises(QueryTimeout):
        c.execute("SELECT 1", timeout=0.1)
    assert made[0].aborted
    c2 = create_connector(SPEC, viewer=ViewerContext(username="ann"))
    c2.connect()
    threading.Timer(0.1, c2.cancel).start()
    with pytest.raises(QueryCancelled):
        c2.execute("SELECT 1")


def test_tables_from_exa_all_columns(exa):
    c = create_connector(SPEC, viewer=ViewerContext(username="ann"))
    infos = c.tables("SALES")
    assert infos[0].name == "ORDERS" and infos[0].columns == [("ID", "integer"), ("NAME", "string")]
