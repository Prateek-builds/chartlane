# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""H3: result cache keyed on viewer identity (in-process LRU+TTL, optional Redis), invalidated by the pool version stamp."""
import datetime as dt
import decimal
import time

import pytest

from chartlane.connectors import registry
from chartlane.connectors import pool_versions as pv
from chartlane.connectors import qcache
from chartlane.connectors.base import ConnectorError, QueryResult
from chartlane.connectors.fake import FakeConnector
from chartlane.data import run
from chartlane.identity import ViewerContext

ANN = ViewerContext(username="ann", full_name="Ann")
BOB = ViewerContext(username="bob", full_name="Bob")
RESULT = QueryResult(columns=["a", "d"], types=["integer", "date"], rows=[[1, dt.date(2024, 1, 2)], [2, None]])


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    for k in ("CHARTLANE_QUERY_CACHE_TTL", "CHARTLANE_QUERY_CACHE_MAX_ENTRIES", "CHARTLANE_QUERY_CACHE_MAX_ROWS", "CHARTLANE_REDIS_URL"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("CHARTLANE_QUERY_CACHE_TTL", "60")
    qcache.reset()
    run.close_pools()
    yield
    qcache.reset()
    run.close_pools()


# ----------------------------------------------------------------------------- the cache itself
def test_get_set_ttl_and_disable(monkeypatch):
    c = qcache.QueryCache(ttl=60, max_entries=10, max_rows=100)
    assert c.get("k") is None
    c.set("k", RESULT)
    got = c.get("k")
    assert got.columns == ["a", "d"] and got.rows == RESULT.rows and got.types == RESULT.types
    got.rows.append([9, None])                         # callers cannot corrupt the cached copy
    assert len(c.get("k").rows) == 2
    now = [time.monotonic()]
    monkeypatch.setattr(qcache, "_now", lambda: now[0])
    c2 = qcache.QueryCache(ttl=5, max_entries=10, max_rows=100)
    c2.set("x", RESULT)
    now[0] += 4.9
    assert c2.get("x") is not None
    now[0] += 0.2
    assert c2.get("x") is None
    off = qcache.QueryCache(ttl=0, max_entries=10, max_rows=100)
    off.set("k", RESULT)
    assert off.enabled is False and off.get("k") is None


def test_lru_eviction_and_row_cap():
    c = qcache.QueryCache(ttl=60, max_entries=2, max_rows=3)
    c.set("a", RESULT); c.set("b", RESULT)
    assert c.get("a") is not None                       # a is now the most recently used
    c.set("c", RESULT)
    assert c.get("b") is None and c.get("a") is not None and c.get("c") is not None
    big = QueryResult(columns=["x"], types=["integer"], rows=[[i] for i in range(4)])
    c.set("big", big)
    assert c.get("big") is None                         # over max_rows: not cached


def test_key_depends_on_viewer_only_for_viewer_bound_identities():
    k = qcache.cache_key
    base = dict(datasource_id="ds1", version=0, sql="SELECT 1")
    assert k(viewer="ann", identity="none", **base) == k(viewer="bob", identity="none", **base)
    assert k(viewer="ann", identity="initial_sql", **base) != k(viewer="bob", identity="initial_sql", **base)
    assert k(viewer="ann", identity="impersonate", **base) != k(viewer="bob", identity="impersonate", **base)
    assert k(viewer="ann", identity="none", credentials="prompt", **base) != k(viewer="bob", identity="none", credentials="prompt", **base)
    assert k(viewer="ann", identity="none", **base) != k(viewer="ann", identity="none", **dict(base, sql="SELECT 2"))
    assert k(viewer="ann", identity="none", **base) != k(viewer="ann", identity="none", **dict(base, version=1))
    assert k(viewer="ann", identity="none", **base) != k(viewer="ann", identity="none", **dict(base, datasource_id="ds2"))
    assert k(viewer=None, identity="initial_sql", **base) != k(viewer="ann", identity="initial_sql", **base)


class FakeRedis:
    def __init__(self):
        self.data, self.ttls = {}, {}

    def get(self, key):
        return self.data.get(key)

    def setex(self, key, ttl, value):
        self.data[key], self.ttls[key] = value, ttl

    def set(self, key, value, ex=None):
        self.data[key], self.ttls[key] = value, ex


def test_redis_layer_roundtrips_types_and_is_shared():
    r = FakeRedis()
    rich = QueryResult(columns=["d", "t", "n", "b", "s"], types=["date", "datetime", "real", "string", "string"],
                       rows=[[dt.date(2024, 1, 2), dt.datetime(2024, 1, 2, 3, 4, 5), decimal.Decimal("1.50"), b"\x00\x01", None]])
    a = qcache.QueryCache(ttl=30, max_entries=10, max_rows=100, redis_client=r)
    a.set("k", rich)
    assert r.ttls and list(r.ttls.values())[0] == 30 and all(isinstance(v, (bytes, str)) for v in r.data.values())
    b = qcache.QueryCache(ttl=30, max_entries=10, max_rows=100, redis_client=r)      # another pod: empty local layer
    got = b.get("k")
    assert got.rows == [[dt.date(2024, 1, 2), dt.datetime(2024, 1, 2, 3, 4, 5), decimal.Decimal("1.50"), b"\x00\x01", None]] and got.types == rich.types
    r.data = {k: b"garbage" for k in r.data}
    assert qcache.QueryCache(ttl=30, max_entries=10, max_rows=100, redis_client=r).get("k") is None      # corrupt value = miss, never an error


def test_redis_failures_never_break_queries():
    class Broken:
        def get(self, k): raise ConnectionError("redis down")
        def setex(self, *a): raise ConnectionError("redis down")
        set = setex
    c = qcache.QueryCache(ttl=30, max_entries=10, max_rows=100, redis_client=Broken())
    c.set("k", RESULT)
    assert c.get("k") is not None                         # local layer still works
    assert qcache.QueryCache(ttl=30, max_entries=10, max_rows=100, redis_client=Broken()).get("k") is None


# ----------------------------------------------------------------------------- through the engine
class Counting(FakeConnector):
    executed = []

    def execute(self, sql, timeout=None):
        Counting.executed.append((sql, self.viewer.username if self.viewer else None))
        return RESULT


def ds(identity="none", credentials=None, i=[0]):
    i[0] += 1
    conn = {"identity": identity}
    if credentials:
        conn["credentials"] = credentials
    return {"id": "ds_cache_%d" % i[0], "kind": "cfake", "connection": conn, "table": "t", "dialect": "duckdb"}


@pytest.fixture
def cfake(monkeypatch):
    Counting.executed = []
    monkeypatch.setitem(registry._FACTORIES, "cfake", lambda spec, credentials, viewer: Counting(viewer=viewer))
    return Counting


def q(datasource, viewer, sql="SELECT a FROM t"):
    return run.build_engine({}, datasource, viewer).execute(sql)


def test_repeat_query_is_served_from_cache_and_shared_without_identity(cfake):
    d = ds("none")
    c1, r1 = q(d, ANN)
    c2, r2 = q(d, ANN)
    c3, r3 = q(d, BOB)                                   # identity none: the service account sees the same data for everybody
    assert len(cfake.executed) == 1 and r1 == r2 == r3 and c1 == ["a", "d"]
    q(d, ANN, "SELECT a, d FROM t")
    assert len(cfake.executed) == 2


def test_viewer_bound_identities_never_share_results(cfake):
    for identity, extra in (("initial_sql", {}), ("impersonate", {}), ("none", {"credentials": "prompt"})):
        if extra:
            continue                                      # prompt credentials need stored credentials: covered in test_m6c_api
        cfake.executed.clear()
        d = ds(identity)
        d["kind"] = "cfake"
        if identity == "impersonate":
            d["kind"] = "cfake"
        q(d, ANN); q(d, ANN); q(d, BOB); q(d, BOB)
        assert [v for _, v in cfake.executed] == ["ann", "bob"], identity


def test_version_bump_ttl_and_errors(cfake, monkeypatch):
    d = ds("none")
    q(d, ANN)
    assert len(cfake.executed) == 1
    from chartlane.server import bootstrap
    monkeypatch.setenv("CHARTLANE_POOL_VERSION_TTL", "0")
    with bootstrap.get_session_factory()() as db:
        pv.bump(db, d["id"])
        db.commit()
    q(d, ANN)
    assert len(cfake.executed) == 2                      # credentials/revision change = new version = miss
    now = [time.monotonic()]
    monkeypatch.setattr(qcache, "_now", lambda: now[0])
    qcache.reset()
    q(d, ANN); q(d, ANN)
    n = len(cfake.executed)
    now[0] += 3600
    q(d, ANN)
    assert len(cfake.executed) == n + 1                  # expired
    monkeypatch.setitem(registry._FACTORIES, "cfail", lambda spec, credentials, viewer: FakeConnector(viewer=viewer, fail_with=ConnectorError("boom")))
    bad = dict(d, id="ds_cache_fail", kind="cfail")
    for _ in range(2):
        with pytest.raises(ConnectorError):
            q(bad, ANN)                                  # errors are never cached (second call raises again, not a cached empty)


def test_ttl_zero_disables(cfake, monkeypatch):
    monkeypatch.setenv("CHARTLANE_QUERY_CACHE_TTL", "0")
    qcache.reset()
    d = ds("none")
    q(d, ANN); q(d, ANN)
    assert len(cfake.executed) == 2


def test_metrics_count_hits_and_misses(cfake):
    from chartlane.ops import metrics
    metrics.reset()
    d = ds("none")
    q(d, ANN); q(d, ANN); q(d, ANN)
    text = metrics.render()
    assert 'chartlane_query_cache_total{result="miss"} 1' in text and 'chartlane_query_cache_total{result="hit"} 2' in text
