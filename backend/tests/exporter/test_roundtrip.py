# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-8: ChartLane -> Tableau (.twb/.twbx) export. Acceptance is a ROUND TRIP: import a file, export the ChartLane workbook, import the export
again and get the same ChartLane workbook (for everything the importer supports). Tableau itself is not needed."""
import copy
import io
import json
import zipfile

import pytest

from chartlane.exporter.twb import export_twb, export_twbx
from chartlane.importer.convert import import_bytes
from tests.importer.conftest import corpus_bytes, needs_hyper

STRICT = ["retail_exasol.twb", "trino_customsql.twb", "mysql_orders.twb", "postgres_join.twb", "extract_exasol_origin.twb"]
DROP = {"import", "internalName", "parquet", "tables", "storeKey"}


def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items() if k not in DROP}
    if isinstance(o, list):
        return [clean(v) for v in o]
    return o


def trip(name):
    wb1 = import_bytes(corpus_bytes(name), name)["workbook"]
    xml, rep = export_twb(copy.deepcopy(wb1))
    wb2 = import_bytes(xml, "exported.twb")["workbook"]
    return wb1, wb2, rep, xml


def calcs(wb):
    return sorted(clean(wb["calcs"]), key=lambda c: (c["datasource"], c["name"]))


@pytest.mark.parametrize("name", STRICT)
def test_datasources_calcs_and_parameters_round_trip(name):
    wb1, wb2, _, _ = trip(name)
    assert clean(wb1["datasources"]) == clean(wb2["datasources"])
    assert calcs(wb1) == calcs(wb2)
    assert clean(wb1["parameters"]) == clean(wb2["parameters"])


SHEET_KEYS = ["datasource", "rows", "columns", "marks", "filters", "sort", "totals", "dualAxis", "marksCards", "measureValues",
              "referenceLines", "format", "title", "parametersShown"]


@pytest.mark.parametrize("name", STRICT)
def test_worksheets_round_trip(name):
    wb1, wb2, _, _ = trip(name)
    assert list(wb1["sheets"]) == list(wb2["sheets"])
    for sname, s1 in wb1["sheets"].items():
        s2 = wb2["sheets"][sname]
        for key in SHEET_KEYS:
            assert clean(s1.get(key)) == clean(s2.get(key)), (name, sname, key)


@pytest.mark.parametrize("name", ["retail_exasol.twb", "extract_sales.twb"])
def test_dashboards_round_trip(name):
    wb1, wb2, _, _ = trip(name)
    assert list(wb1["dashboards"]) == list(wb2["dashboards"]) and wb1["order"] == wb2["order"]
    for dname, d1 in wb1["dashboards"].items():
        d2 = wb2["dashboards"][dname]
        for key in ("size", "root", "zones", "deviceLayouts", "actions"):
            assert clean(d1.get(key)) == clean(d2.get(key)), (dname, key)


def test_the_export_is_well_formed_twb_xml_with_original_formulas_and_connections():
    wb1, _, rep, xml = trip("retail_exasol.twb")
    text = xml.decode("utf-8")
    assert text.lstrip().startswith("<?xml") and "<workbook" in text and 'class=\'exasol\'' in text.replace('"', "'")
    assert "SUM([Profit])/SUM([Sales])" in text and "REGISTER_SESSION" in text and "[TableauServerUser]" in text
    from lxml import etree
    root = etree.fromstring(xml)
    assert [w.get("name") for w in root.iterfind("./worksheets/worksheet")] == list(wb1["sheets"])
    assert [d.get("name") for d in root.iterfind("./dashboards/dashboard")] == list(wb1["dashboards"])


def test_not_round_trippable_parts_are_reported_not_dropped():
    wb = import_bytes(corpus_bytes("unsupported_features.twb"), "u.twb")["workbook"]
    xml, rep = export_twb(copy.deepcopy(wb))
    assert xml and isinstance(rep, list)
    assert all(set(e) >= {"kind", "name", "status", "code", "message"} for e in rep)
    codes = {e["code"] for e in rep}
    assert "not_exported" in codes                                            # unsupported stubs (map mark, trend line ...) are listed
    assert import_bytes(xml, "again.twb")["workbook"]["sheets"].keys() == wb["sheets"].keys()


def test_twbx_is_a_zip_with_the_twb_and_the_assets():
    wb = import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb")["workbook"]
    data, rep = export_twbx(copy.deepcopy(wb), name="orders")
    z = zipfile.ZipFile(io.BytesIO(data))
    assert z.namelist()[0] == "orders.twb" and b"<workbook" in z.read("orders.twb")
    back = import_bytes(data, "orders.twbx")["workbook"]
    assert clean(back["datasources"]) == clean(wb["datasources"])


@needs_hyper
def test_twbx_converts_the_parquet_extract_back_to_hyper(tmp_path):
    res = import_bytes(corpus_bytes("extract_exasol_origin.twbx"), "o.twbx", out_dir=str(tmp_path))
    wb = res["workbook"]
    data, rep = export_twbx(copy.deepcopy(wb), name="orders")
    names = zipfile.ZipFile(io.BytesIO(data)).namelist()
    assert any(n.endswith(".hyper") for n in names)
    again = import_bytes(data, "orders.twbx", out_dir=str(tmp_path / "again"))["workbook"]
    assert again["datasources"][0]["extract"]["tables"][0]["rows"] == 3


def test_condition_sets_round_trip():
    wb1, wb2, _, _ = trip("condition_sets.twb")
    assert clean(wb1["datasources"]) == clean(wb2["datasources"]) and clean(wb1["parameters"]) == clean(wb2["parameters"])
    assert [s["name"] for s in wb2["datasources"][0]["sets"]] == ["Top Statuses", "Top By Param", "Big Statuses"]
