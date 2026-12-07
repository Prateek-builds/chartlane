# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.connectors.base import ConnectionSpec
from chartlane.connectors.engine import ConnectorEngine, build_engine
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.base import QueryResult, TableInfo
from chartlane.connectors.pools import IdentityRequired, ViewerPools
from chartlane.data.engine import Engine
from chartlane.identity import ViewerContext

ANN = ViewerContext(username="ann", full_name="Ann A")


def test_engine_runs_on_connector_with_custom_sql_and_params():
    c = FakeConnector(results={"SELECT 1": QueryResult(["a"], ["integer"], [[1]])}, table_infos=[])
    eng = ConnectorEngine(c, "duckdb", relation="(SELECT a FROM t WHERE a > 3) AS t")
    assert isinstance(eng, Engine) and eng.dialect == "duckdb"
    assert eng.relation == "(SELECT a FROM t WHERE a > 3) AS t"
    assert eng.execute("SELECT 1") == (["a"], [[1]])


def test_columns_from_described_relation():
    c = FakeConnector(results={})
    eng = ConnectorEngine(c, "postgres", relation='"s"."t"', columns=[("id", "integer"), ("name", "string")])
    assert eng.columns() == [("id", "integer"), ("name", "string")]
    assert [f["name"] for f in eng.fields()] == ["id", "name"]


def test_build_engine_custom_sql_with_parameters_and_viewer_pool():
    made = []

    def factory(spec, viewer):
        c = FakeConnector(viewer=viewer)
        made.append(c)
        return c

    spec = ConnectionSpec(kind="fake", identity="initial_sql", initial_sql="SET u = '[TableauServerUser]'")
    pools = ViewerPools(spec, factory)
    eng = build_engine(spec, pools, ANN, "exasol", custom_sql="SELECT a FROM t WHERE r = <Parameters.Region>",
                       parameters={"Region": "East"})
    assert eng.relation == "(SELECT a FROM t WHERE r = 'East') AS t"
    eng.execute("SELECT 1")
    assert made[0].statements[0] == ("SET u = 'ann'", "ann")
    assert made[0].statements[-1][1] == "ann"


def test_build_engine_requires_viewer_when_identity_needed():
    spec = ConnectionSpec(kind="fake", identity="impersonate")
    pools = ViewerPools(spec, lambda s, v: FakeConnector(viewer=v))
    eng = build_engine(spec, pools, None, "trino", table="s.t")
    with pytest.raises(IdentityRequired):
        eng.execute("SELECT 1")
    assert eng.relation == '"s"."t"'
