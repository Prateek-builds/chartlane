# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Data blending (Tableau): primary + secondary data sources per sheet; secondary fields are aggregated to the link level and left-joined
to the primary result; ATTR shows * when several values share a link value (Sheet Spec v0.4: sheet.blend)."""
import duckdb
import pytest

from chartlane.data.run import close_pools, run_sheet


def pill(field, agg="NONE", discrete=True, datasource=None):
    p = {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}
    if datasource:
        p["datasource"] = datasource
    return p


@pytest.fixture
def dss(tmp_path):
    path = str(tmp_path / "b.duckdb")
    c = duckdb.connect(path)
    c.execute("CREATE TABLE sales(region VARCHAR, amount DOUBLE)")
    c.execute("INSERT INTO sales VALUES ('East',100),('East',50),('West',70),('North',30)")
    c.execute("CREATE TABLE targets(region VARCHAR, target DOUBLE, owner VARCHAR)")
    c.execute("INSERT INTO targets VALUES ('East',500,'Ann'),('East',100,'Ann'),('West',300,'Bob'),('West',50,'Bo2'),('South',400,'Zed')")
    c.execute("CREATE TABLE targets_b(area VARCHAR, goal DOUBLE)")
    c.execute("INSERT INTO targets_b VALUES ('East',1000),('West',2000)")
    c.close()
    conn = {"database": path}
    out = {"p": {"id": "p", "kind": "duckdb", "connection": conn, "table": "sales"},
           "s": {"id": "s", "kind": "duckdb", "connection": conn, "table": "targets"},
           "b": {"id": "b", "kind": "duckdb", "connection": conn, "table": "targets_b"}}
    yield out
    close_pools()


WB = {"datasources": [{"id": "p", "name": "P"}, {"id": "s", "name": "S"}, {"id": "b", "name": "B"}], "calcs": [], "parameters": []}


def sheet(rows, blend, filters=None, columns=None):
    return {"datasource": "p", "columns": columns if columns is not None else [pill("region")], "rows": rows, "marks": {"type": "bar"}, "filters": filters or [],
            "measureValues": [], "sort": [], "blend": blend}


def by_region(res):
    names = [c["name"] for c in res["columns"]]
    return {r[0]: r[1:] for r in res["rows"]}, names


def test_secondary_measure_is_aggregated_at_the_link_and_attr_marks_several_values(dss):
    s = sheet([pill("amount", "SUM", False), pill("target", "SUM", False, "s"), pill("owner", "ATTR", True, "s")],
              {"primary": "p", "secondaries": [{"datasource": "s"}]})                       # no links given: same-named dimension `region`
    res = run_sheet(WB, s, dss["p"], datasources=dss)
    got, names = by_region(res)
    assert got["East"] == [150.0, 600.0, "Ann"] and got["West"] == [70.0, 350.0, "*"]
    assert got["North"] == [30.0, None, None]                       # primary members without a secondary match stay (left join)
    assert "South" not in got                                       # secondary-only members are not added
    assert [c.get("source") for c in res["columns"]][-2:] == ["s", "s"]


def test_explicit_link_between_differently_named_fields(dss):
    s = sheet([pill("amount", "SUM", False), pill("goal", "SUM", False, "b")],
              {"primary": "p", "secondaries": [{"datasource": "b", "links": [{"primaryField": "region", "secondaryField": "area", "active": True}]}]})
    got, _ = by_region(run_sheet(WB, s, dss["p"], datasources=dss))
    assert got["East"] == [150.0, 1000.0] and got["West"] == [70.0, 2000.0] and got["North"] == [30.0, None]


def test_inactive_link_means_no_blend_for_that_field_and_filters_go_to_their_source(dss):
    s = sheet([pill("amount", "SUM", False), pill("target", "SUM", False, "s")],
              {"primary": "p", "secondaries": [{"datasource": "s", "links": [{"primaryField": "region", "secondaryField": "region", "active": False}]}]})
    got, _ = by_region(run_sheet(WB, s, dss["p"], datasources=dss))
    assert got["East"][1] is None                                    # inactive link: nothing is joined
    flt = {"kind": "categorical", "field": pill("owner", datasource="s"), "values": ["Ann"], "exclude": False}
    s2 = sheet([pill("amount", "SUM", False), pill("target", "SUM", False, "s")], {"primary": "p", "secondaries": [{"datasource": "s"}]}, [flt])
    got, _ = by_region(run_sheet(WB, s2, dss["p"], datasources=dss))
    assert got["East"] == [150.0, 600.0] and got["West"] == [70.0, None]   # the secondary filter only trims the secondary


def test_a_view_without_the_link_field_is_a_clear_error(dss):
    s = sheet([pill("amount", "SUM", False), pill("target", "SUM", False, "s")], {"primary": "p", "secondaries": [{"datasource": "s"}]},
              columns=[])
    with pytest.raises(ValueError, match="link"):
        run_sheet(WB, s, dss["p"], datasources=dss)
