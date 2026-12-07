# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Whole-file tests over the synthetic corpus: expected status and codes, coverage, and compile round trip."""
import json
from pathlib import Path

import duckdb
import pytest
from lxml import etree

from chartlane.importer.convert import import_bytes
from chartlane.importer.package import load_package
from .conftest import ALL_FILES, corpus_bytes, corpus_root

FLAG = "retail_exasol.twb"


def rcodes(res, status=None):
    return [e["code"] for e in res["report"]["entries"] if e.get("code") and (status is None or e["status"] == status)]


def test_flagship_workbook_shape(imported):
    res = imported(FLAG)
    wb, rep = res["workbook"], res["report"]
    assert wb["chartlane"] == "0.1" and wb["name"] == "retail_exasol"
    assert wb["import"]["source"] == FLAG and wb["import"]["kind"] == "twb" and wb["import"]["version"] == "18.1"
    assert [d["id"] for d in wb["datasources"]] == ["ds_orders_sales"]
    assert list(wb["sheets"]) == ["Sales by Category", "Monthly Trend", "Crosstab", "Top Customers", "Running Total",
                                  "Dual Axis", "Groups and Bins"]
    assert list(wb["dashboards"]) == ["Overview"] and wb["order"] == list(wb["sheets"]) + ["Overview"]
    assert len(wb["calcs"]) == 10 and len(wb["parameters"]) == 4
    ds = wb["datasources"][0]
    assert isinstance(ds["fields"], dict) and ds["groups"][0]["name"] == "Region (group)" and ds["bins"] and ds["sets"]
    assert "deviceLayouts" in wb["dashboards"]["Overview"] and wb["sheets"]["Dual Axis"]["marksCards"]
    assert wb["dashboards"]["Overview"]["actions"][0]["type"] == "filter"
    assert wb["datasources"][0]["connection"]["kind"] == "exasol" and wb["datasources"][0]["initialSql"]["placeholders"]
    assert rep["status"] == "amber" and rep["counts"]["red"] == 0
    assert {"folders_not_mapped", "style_unmapped", "initial_sql_placeholders"} <= set(rcodes(res))
    assert not {"group_to_calc", "bin_to_calc", "set_to_calc", "dual_axis_marks_collapsed", "zone_web"} & set(rcodes(res))
    json.dumps(wb)  # plain JSON


EXPECT = {  # file -> (worst status, codes that must appear, status of those)
    "trino_customsql.twb": ("amber", {"custom_sql_parameters", "initial_sql_placeholders", "datetime_parameter", "agg_passthrough"}),
    "mysql_orders.twb": ("green", set()),
    "postgres_join.twb": ("amber", {"join_as_sql"}),
    "published_consumer.twb": ("amber", {"published_source_reference"}),
    "shared_source.tds": ("green", {"initial_sql_placeholders"}),
    "shared_source.tdsx": ("green", {"initial_sql_placeholders"}),
    "extract_sales.twb": ("amber", {"extract_file_missing"}),
    "relationships_blend.twb": ("amber", {"relationships_imported", "blend_links_default"}),
    "unsupported_features.twb": ("red", {"connection_unsupported", "cross_connection_join", "mark_unsupported",
                                         "topn_expression", "trend_line_not_supported",
                                         "forecast_not_supported", "action_unsupported", "zone_unsupported",
                                         "story_not_supported", "button_target_unmapped"}),
}


@pytest.mark.parametrize("name", sorted(EXPECT))
def test_expected_status_and_codes(imported, name):
    res = imported(name)
    status, want = EXPECT[name]
    assert res["report"]["status"] == status
    assert want <= set(rcodes(res)), want - set(rcodes(res))
    if status != "red":
        assert res["report"]["counts"]["red"] == 0


def test_twbx_hyper_extract_becomes_parquet(imported):
    res = imported("extract_sales.twbx")
    ds = res["workbook"]["datasources"][0]
    try:
        import tableauhyperapi  # noqa: F401
    except ImportError:
        assert "hyper_unavailable" in rcodes(res, "amber")
        return
    assert "hyper_to_parquet" in rcodes(res, "amber")
    assert ds["extract"]["parquet"] and Path(ds["extract"]["parquet"]).exists() and ds["extract"]["tables"][0]["rows"] == 3
    assert any(p.endswith("logo.png") for p in res["assets"].values()) and Path(list(res["assets"].values())[0]).exists()
    assert res["report"]["status"] == "amber" and res["report"]["counts"]["red"] == 0


def test_datasource_extras_reach_the_workbook(imported):
    ds = imported("trino_customsql.twb")["workbook"]["datasources"][0]
    assert ds["startOfWeek"] == "monday" and ds["filters"][0]["values"] == ["EMEA"]


def test_tds_import_is_a_datasource_bundle(imported):
    wb = imported("shared_source.tds")["workbook"]
    assert wb["import"]["kind"] == "tds" and wb["sheets"] == {} and wb["dashboards"] == {}
    assert len(wb["datasources"]) == 1 and wb["datasources"][0]["relation"]["type"] == "custom_sql"
    assert wb["calcs"][0]["name"] == "Amount per Order"
    assert imported("shared_source.tdsx")["workbook"]["datasources"] == wb["datasources"]


def test_relationships_and_blend_datasources_still_import(imported):
    wb = imported("relationships_blend.twb")["workbook"]
    assert [d["id"] for d in wb["datasources"]] == ["ds_orders_returns", "ds_targets_csv_in_exasol"]
    assert wb["sheets"]["Amount by Region"].get("unsupported") in (None, [])
    entries = imported("relationships_blend.twb")["report"]["entries"]
    rel = [e for e in entries if e["code"] == "relationships_imported"][0]
    assert rel["kind"] == "workbook" and rel["status"] == "green" and "relationship" in rel["message"]


# ---- every element is imported or reported -------------------------------------------------------------
def independent_inventory(name):
    """Count source elements with plain XPath, without using importer code (apart from unzipping)."""
    root = corpus_root(name)
    nonparam = [d for d in root.xpath("./datasources/datasource | self::datasource") if d.get("name") != "Parameters"]
    inv = {
        "datasource": len(nonparam),
        "parameter": len(root.xpath("//datasource[@name='Parameters']/column")),
        "calc": sum(len(d.xpath("./column[calculation/@class='tableau']")) for d in nonparam),
        "group": sum(len(d.xpath("./column[calculation/@class='categorical-bin']")) for d in nonparam),
        "bin": sum(len(d.xpath("./column[calculation/@class='bin']")) for d in nonparam),
        "set": sum(len(d.xpath("./group[@user:ui-builder='filter-group']", namespaces={"user": "http://www.tableausoftware.com/xml/user"})) for d in nonparam),
        "hierarchy": sum(len(d.xpath("./drill-paths/drill-path")) for d in nonparam),
        "folder": sum(len(d.xpath("./folders-common/folder")) for d in nonparam),
        "worksheet": len(root.xpath("//worksheets/worksheet")),
        "filter": len(root.xpath("//worksheet/table/view/filter")) + len(root.xpath("./datasources/datasource/filter")),
        "refline": len(root.xpath("//worksheet/table/*[self::reference-line or self::reference-band or self::reference-distribution]")),
        "dashboard": len(root.xpath("//dashboards/dashboard")),
        "device": len(root.xpath("//devicelayouts/devicelayout")),
        "zone": len(root.xpath("//dashboard//zone")),
        "action": len(root.xpath("//actions/action")),
    }
    return {k: v for k, v in inv.items() if v}


@pytest.mark.parametrize("name", [n for n in ALL_FILES if not n.endswith("x")])
def test_every_element_has_a_report_entry(imported, name):
    rep = imported(name)["report"]
    inv = independent_inventory(name)
    assert rep["inventory"] == inv  # the importer counted the same source elements
    for kind, n in inv.items():
        names = {e["name"] for e in rep["entries"] if e["kind"] == kind}
        assert len(names) == n, (name, kind, n, sorted(names))


def test_inventory_covers_calcs_zones_actions_in_flagship(imported):
    inv = imported(FLAG)["report"]["inventory"]
    assert inv["worksheet"] == 7 and inv["zone"] == 20 and inv["action"] == 3 and inv["parameter"] == 4
    assert inv["calc"] == 10 and (inv["group"], inv["bin"], inv["set"]) == (1, 1, 1) and inv["device"] == 1


def test_story_is_reported(imported):
    entries = imported("unsupported_features.twb")["report"]["entries"]
    assert [e for e in entries if e["code"] == "story_not_supported"][0]["kind"] == "workbook"


def test_no_silent_drop_of_unknown_xml(imported):
    """Every worksheet/dashboard name of the source is a key in the workbook, even when red."""
    for name in ("unsupported_features.twb", "relationships_blend.twb", "trino_customsql.twb"):
        root = corpus_root(name)
        wb = imported(name)["workbook"]
        assert {w.get("name") for w in root.xpath("//worksheets/worksheet")} == set(wb["sheets"])
        assert {d.get("name") for d in root.xpath("//dashboards/dashboard")} == set(wb["dashboards"])


# ---- imported workbooks compile and run on synthetic data --------------------------------------------------
_TC = ("compiler (M5, pills.py:381/402) rejects a pill that carries tableCalc.computeUsing when its field is a formula table calc "
       "(RUNNING_SUM, WINDOW_AVG, RANK, LOOKUP, TOTAL), although contracts/sheet-spec.md says addressing goes on that pill")
_GBS = "compiler does not resolve datasources[].groups/bins/sets as fields yet (Sheet Spec v0.2: they are fields, not calcs)"
GAPS = {  # (file, sheet) -> reason. M18 rem-m13-n3/n4: groups/bins/sets and formula table calcs now compile; one engine bug is left
    ("trino_customsql.twb", "Share Table"): "engine (M5): a categorical filter on a boolean calc renders `a > b IN (TRUE)` without parentheses "
                                            "(DuckDB: Cannot compare DATE and BOOLEAN)",
}


def make_engine(ds):
    from chartlane.data.engine import DuckDBEngine
    con = duckdb.connect()
    cols = []
    for fname, f in ds["fields"].items():
        t = {"string": "VARCHAR", "integer": "INTEGER", "real": "DOUBLE", "date": "DATE", "datetime": "TIMESTAMP",
             "boolean": "BOOLEAN"}.get(f["type"], "VARCHAR")
        cols.append('"%s" %s' % (fname, t))
    con.execute("CREATE TABLE t(%s)" % ", ".join(cols))
    for i in range(12):
        vals = []
        for f in ds["fields"].values():
            dt = f["type"]
            vals.append({"string": "v%d" % (i % 4), "integer": i, "real": i * 10.5, "date": "2024-0%d-1%d" % (1 + i % 6, i % 9),
                         "datetime": "2024-0%d-1%d 10:00:00" % (1 + i % 6, i % 9), "boolean": bool(i % 2)}.get(dt, "x"))
        con.execute("INSERT INTO t VALUES (%s)" % ", ".join("?" * len(vals)), vals)
    return DuckDBEngine(con, '"t"')


COMPILE_FILES = ["retail_exasol.twb", "trino_customsql.twb", "mysql_orders.twb", "postgres_join.twb", "published_consumer.twb"]


@pytest.mark.parametrize("name", COMPILE_FILES)
def test_imported_sheets_compile_with_the_existing_compiler(imported, name):
    from chartlane.compiler.sheet import compile_sheet
    wb = imported(name)["workbook"]
    engines = {d["id"]: make_engine(d) for d in wb["datasources"]}
    ran = 0
    for sname, sheet in wb["sheets"].items():
        if sheet.get("unsupported") or (name, sname) in GAPS:
            continue
        res = compile_sheet(wb, sheet, engine=engines[sheet["datasource"]])
        assert "sql" in res and "rows" in res, sname
        ran += 1
    gapped = [k for k in GAPS if k[0] == name]
    assert ran >= 1 or len(gapped) == len([1 for sh in wb['sheets'].values() if not sh.get('unsupported')])
