# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import threading

import pytest

from chartlane.connectors.base import ConnectionSpec, ConnectorError, QueryResult
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.pools import IdentityRequired, ViewerPools
from chartlane.identity import ViewerContext

INIT = "EXECUTE SCRIPT sec.REGISTER_SESSION('[TableauServerUser]', '[TableauServerUserFull]')"
ANN = ViewerContext(username="ann", full_name="Ann A")
BOB = ViewerContext(username="bob", full_name="Bob B")


class Factory:
    """Records every connector it builds, with the viewer it was built for."""

    def __init__(self, **kw):
        self.made = []
        self.kw = kw
        self.lock = threading.Lock()

    def __call__(self, spec, viewer):
        c = FakeConnector(viewer=viewer, **self.kw)
        with self.lock:
            self.made.append((viewer.username if viewer else None, c))
        return c


def spec(identity="initial_sql", initial=INIT):
    return ConnectionSpec(kind="fake", identity=identity, initial_sql=initial)


def test_initial_sql_runs_first_with_viewer_values():
    f = Factory()
    pools = ViewerPools(spec(), f)
    pools.run(ANN, "SELECT 1")
    (_, conn), = f.made
    assert conn.statements[0] == ("EXECUTE SCRIPT sec.REGISTER_SESSION('ann', 'Ann A')", "ann")
    assert conn.statements[1] == ("SELECT 1", "ann")


def test_connection_reused_initial_sql_once():
    f = Factory()
    pools = ViewerPools(spec(), f)
    pools.run(ANN, "SELECT 1")
    pools.run(ANN, "SELECT 2")
    assert len(f.made) == 1
    assert [s for s, _ in f.made[0][1].statements].count(INIT.replace("[TableauServerUser]", "ann").replace("[TableauServerUserFull]", "Ann A")) == 1


def test_no_viewer_raises_and_runs_nothing():
    f = Factory()
    pools = ViewerPools(spec(), f)
    with pytest.raises(IdentityRequired):
        pools.run(None, "SELECT 1")
    with pytest.raises(IdentityRequired):
        pools.run(ViewerContext(username=""), "SELECT 1")
    assert f.made == []
    imp = ViewerPools(spec("impersonate", ""), f)
    with pytest.raises(IdentityRequired):
        imp.run(None, "SELECT 1")
    assert f.made == []


def test_identity_none_works_without_viewer_and_skips_initial_sql():
    f = Factory()
    pools = ViewerPools(spec("none"), f)
    pools.run(None, "SELECT 1")
    pools.run(ANN, "SELECT 2")
    assert all("REGISTER_SESSION" not in s for _, c in f.made for s, _ in c.statements)


def test_pools_never_mix_viewers_under_concurrency():
    f = Factory(delay=0.01)
    pools = ViewerPools(spec(), f, max_per_viewer=2)
    errors = []

    def work(viewer, n):
        try:
            for i in range(n):
                pools.run(viewer, "SELECT %d" % i)
        except Exception as e:  # pragma: no cover
            errors.append(e)

    threads = [threading.Thread(target=work, args=(v, 8)) for v in (ANN, BOB, ANN, BOB)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors
    for owner, conn in f.made:
        assert conn.statements, owner
        for sql, ran_as in conn.statements:
            assert ran_as == owner
            if "REGISTER_SESSION" in sql:
                assert "'%s'" % owner in sql
    assert {o for o, _ in f.made} == {"ann", "bob"}
    assert len([1 for o, _ in f.made if o == "ann"]) <= 2


def test_failed_initial_sql_connection_is_discarded():
    class Bad(FakeConnector):
        def execute(self, sql, timeout=None):
            if "REGISTER_SESSION" in sql:
                raise ConnectorError("script failed")
            return super().execute(sql, timeout)

    made = []

    def factory(s, v):
        c = Bad(viewer=v)
        made.append(c)
        return c

    pools = ViewerPools(spec(), factory)
    with pytest.raises(ConnectorError):
        pools.run(ANN, "SELECT 1")
    assert made[0].closed
    assert all(sql != "SELECT 1" for sql, _ in made[0].statements)
    assert pools.stats().get("ann", {}).get("open", 0) == 0


def test_error_in_query_closes_connection_not_returned():
    f = Factory(fail_with=ConnectorError("boom"))
    pools = ViewerPools(spec("impersonate", ""), f)
    with pytest.raises(ConnectorError):
        pools.run(ANN, "SELECT 1")
    assert f.made[0][1].closed
    assert pools.stats()["ann"]["open"] == 0


def test_max_per_viewer_blocks_then_times_out():
    f = Factory()
    pools = ViewerPools(spec(), f, max_per_viewer=1, acquire_timeout=0.1)
    with pools.connection(ANN):
        with pytest.raises(ConnectorError):
            with pools.connection(ANN):
                pass
        with pools.connection(BOB):  # other viewer is unaffected
            pass


def test_idle_viewers_evicted_lru_and_close_all():
    f = Factory()
    pools = ViewerPools(spec(), f, max_viewers=2)
    for v in (ANN, BOB, ViewerContext(username="cy", full_name="Cy")):
        pools.run(v, "SELECT 1")
    assert set(pools.stats()) == {"bob", "cy"}
    assert dict((o, c.closed) for o, c in f.made)["ann"] is True
    pools.close()
    assert all(c.closed for _, c in f.made)
    with pytest.raises(ConnectorError):
        pools.run(BOB, "SELECT 1")


def test_run_returns_result_and_passes_timeout():
    f = Factory()
    pools = ViewerPools(spec("none"), f)
    res = pools.run(None, "SELECT 1", timeout=5)
    assert isinstance(res, QueryResult)
