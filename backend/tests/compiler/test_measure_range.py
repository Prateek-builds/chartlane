# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""FL-11/12: the range a measure filter opens on is the aggregated value at the sheet's level of detail."""
import pytest
from fastapi.testclient import TestClient

from tests.conftest import SALES
from chartlane.compiler.measure_range import measure_range
from chartlane.app import app

from .test_sheet import calc, measure, pill, sheet, workbook

SUM_SALES = {"field": "Sales", "agg": "SUM", "discrete": False}


def by(index):
    totals = {}
    for row in SALES:
        if row[5] is not None:
            totals[row[index]] = totals.get(row[index], 0) + row[5]
    return totals


def test_range_is_the_aggregate_per_mark_not_the_row_range(engine):
    sh = sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")])
    got = measure_range(workbook(), sh, SUM_SALES, engine)
    per_category = by(2)
    assert got["min"] == pytest.approx(min(per_category.values()))
    assert got["max"] == pytest.approx(max(per_category.values()))
    assert got["count"] == len(per_category)
    assert got["max"] > max(r[5] for r in SALES if r[5] is not None)           # not the record range


def test_range_follows_the_views_level_of_detail(engine):
    coarse = measure_range(workbook(), sheet(columns=[pill("Region")]), SUM_SALES, engine)
    fine = measure_range(workbook(), sheet(columns=[pill("Region"), pill("Category")]), SUM_SALES, engine)
    assert coarse["max"] == pytest.approx(max(by(1).values()))
    assert fine["max"] < coarse["max"] or fine["count"] > coarse["count"]
    none = measure_range(workbook(), sheet(), SUM_SALES, engine)               # no dimension: one mark, the grand total
    assert none["min"] == none["max"] == pytest.approx(sum(r[5] for r in SALES if r[5] is not None)) and none["count"] == 1


def test_other_filters_apply_but_the_own_filter_does_not(engine):
    own = {"field": {"field": "Sales", "agg": "SUM"}, "kind": "range", "min": 400}
    other = {"field": pill("Region"), "kind": "categorical", "values": ["East"]}
    sh = sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")], filters=[own, other])
    got = measure_range(workbook(), sh, SUM_SALES, engine)
    east = {}
    for row in SALES:
        if row[1] == "East":
            east[row[2]] = east.get(row[2], 0) + row[5]
    assert (got["min"], got["max"]) == (pytest.approx(min(east.values())), pytest.approx(max(east.values())))
    database = measure_range(workbook(), sh, SUM_SALES, engine, mode="database")
    assert database["max"] == pytest.approx(max(by(2).values()))
    with pytest.raises(ValueError, match="mode"):
        measure_range(workbook(), sh, SUM_SALES, engine, mode="bogus")


def test_avg_and_calculated_measures_and_all_null(engine):
    sh = sheet(columns=[pill("Category")])
    avg = measure_range(workbook(), sh, {"field": "Sales", "agg": "AVG"}, engine)
    sums, counts = {}, {}
    for r in SALES:
        if r[5] is not None:
            sums[r[2]] = sums.get(r[2], 0) + r[5]
            counts[r[2]] = counts.get(r[2], 0) + 1
    assert avg["max"] == pytest.approx(max(sums[c] / counts[c] for c in sums))
    wb = workbook(calcs=[calc("Margin", "SUM([Profit]) / SUM([Sales])")])
    margin = measure_range(wb, sh, {"field": "Margin", "agg": "NONE"}, engine)
    assert margin["min"] <= margin["max"] and margin["count"] == 3
    hidden = {"field": pill("Category"), "kind": "categorical", "values": []}
    empty = measure_range(workbook(), sheet(columns=[pill("Category")], filters=[hidden]), SUM_SALES, engine)
    assert empty["min"] is None and empty["max"] is None and empty["count"] == 0


def test_api_endpoint(engine, monkeypatch):
    import chartlane.api.authoring as authoring

    monkeypatch.setattr(authoring, "_engine_with_datasource", lambda caller, wb, ds, pv: (engine, {"id": ds}))
    payload = {"workbook": workbook(), "sheet": sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")]),
               "pill": SUM_SALES}
    with TestClient(app) as client:
        ok = client.post("/api/measure-range", json=payload)
        assert ok.status_code == 200, ok.text
        assert ok.json()["max"] == pytest.approx(max(by(2).values()))
        bad = client.post("/api/measure-range", json=dict(payload, mode="nope"))
        assert bad.status_code == 400 and "mode" in bad.json()["detail"]
        missing = client.post("/api/measure-range", json=dict(payload, pill={"field": "Nope", "agg": "SUM"}))
        assert missing.status_code == 400
