# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import threading
import time

import pytest

from chartlane.connectors import running
from chartlane.connectors.base import ConnectionSpec, QueryCancelled, QueryTimeout
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.pools import ViewerPools
from chartlane.identity import ViewerContext
from tests.server.conftest import api, db  # noqa: F401

ANN = ViewerContext(username="ann", full_name="Ann")


class Stub:
    def __init__(self):
        self.cancelled = 0

    def cancel(self):
        self.cancelled += 1


def test_registry_owner_rules():
    s = Stub()
    running.register("q1", "ann", s)
    assert running.cancel("q1", "bob") is False and s.cancelled == 0
    assert running.cancel("q1", "bob", is_admin=True) is True and s.cancelled == 1
    assert running.cancel("q1", "ann") is True and s.cancelled == 2
    running.unregister("q1")
    assert running.cancel("q1", "ann") is False and running.cancel("nope", "ann") is False
    running.unregister("never-registered")         # no error


def test_registry_survives_a_failing_cancel():
    class Bad:
        def cancel(self):
            raise RuntimeError("driver exploded")

    running.register("q2", "ann", Bad())
    assert running.cancel("q2", "ann") in (True, False)
    running.unregister("q2")


def test_pools_register_running_queries_and_cancel_works():
    pools = ViewerPools(ConnectionSpec(kind="fake"), lambda spec, viewer: FakeConnector(viewer=viewer, delay=2.0))
    out = {}

    def work():
        running.current_query_id.set("slow-1")
        try:
            pools.run(ANN, "SELECT 1")
            out["r"] = "finished"
        except QueryCancelled:
            out["r"] = "cancelled"
        except Exception as e:      # pragma: no cover
            out["r"] = repr(e)

    t = threading.Thread(target=work)
    t.start()
    deadline = time.time() + 2
    cancelled = False
    while time.time() < deadline and not cancelled:
        cancelled = running.cancel("slow-1", "ann")
        time.sleep(0.02)
    t.join(5)
    assert cancelled and out["r"] == "cancelled"
    assert running.cancel("slow-1", "ann") is False        # unregistered after the query ended


def test_default_timeout_from_env_and_datasource(monkeypatch):
    from chartlane.connectors import registry
    from chartlane.data import run
    registry.register("slowfake", lambda spec, credentials, viewer: FakeConnector(viewer=viewer, delay=2.0))
    run.close_pools()
    ds = {"id": "ds_slow", "kind": "slowfake", "connection": {}, "table": "t", "dialect": "duckdb", "timeout_seconds": 0.1}
    t0 = time.time()
    with pytest.raises(QueryTimeout):
        run.build_engine({}, ds, ANN).execute("SELECT 1")
    assert time.time() - t0 < 1.5
    run.close_pools()
    monkeypatch.setenv("CHARTLANE_QUERY_TIMEOUT_SECONDS", "0.1")
    ds2 = dict(ds, id="ds_slow2")
    ds2.pop("timeout_seconds")
    with pytest.raises(QueryTimeout):
        run.build_engine({}, ds2, ANN).execute("SELECT 1")
    run.close_pools()
    monkeypatch.setenv("CHARTLANE_QUERY_TIMEOUT_SECONDS", "0")
    fast = {"id": "ds_fast", "kind": "vfake2", "connection": {}, "table": "t", "dialect": "duckdb"}
    registry.register("vfake2", lambda spec, credentials, viewer: FakeConnector(viewer=viewer))
    run.build_engine({}, fast, ANN).execute("SELECT 1")
    run.close_pools()


def test_cancel_endpoint(api):
    s = Stub()
    running.register("web-1", "carol", s)
    assert api.as_("carol").post("/api/query/cancel", json={"queryId": "web-1"}).json() == {"cancelled": True}
    assert api.as_("erin").post("/api/query/cancel", json={"queryId": "web-1"}).json() == {"cancelled": False}
    assert api.as_("admin").post("/api/query/cancel", json={"queryId": "web-1"}).json() == {"cancelled": True}
    assert s.cancelled == 2
    assert api.as_("carol").post("/api/query/cancel", json={"queryId": "ghost"}).json() == {"cancelled": False}
    assert api.as_("carol").post("/api/query/cancel", json={"queryId": "bad id!"}).status_code in (400, 422)
    assert api.as_("carol").post("/api/query/cancel", json={}).status_code in (400, 422)
    running.unregister("web-1")


def test_query_accepts_query_id(api):
    body = {"workbook": {"datasources": [{"id": "ds1", "name": "Data"}], "calcs": [], "parameters": []},
            "sheet": {"datasource": "ds1", "columns": [], "rows": [], "marks": {"type": "bar"}}, "queryId": "abc-123"}
    r = api.as_("carol").post("/api/query", json=body)
    assert r.status_code != 422
    bad = dict(body, queryId="x" * 80)
    assert api.as_("carol").post("/api/query", json=bad).status_code == 422
