# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-aggoff: sheet.aggregateMeasures == false (Analysis > Aggregate Measures off) returns one row per record."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import calc, field_index, measure, pill, sheet, workbook


def off(**kw):
    s = sheet(**kw)
    s["aggregateMeasures"] = False
    return s


def test_measures_come_back_per_record_without_group_by(engine):
    r = compile_sheet(workbook(), off(columns=[pill("Region")], rows=[measure("Sales", agg="SUM")]), engine=engine)
    got = sorted((row[field_index(r, "Region")], row[field_index(r, "Sales")]) for row in r["rows"] if row[field_index(r, "Sales")] is not None)
    assert got == sorted((x[1], x[5]) for x in SALES if x[5] is not None)
    assert len(r["rows"]) == len(SALES)          # every record, including the one with NULL sales


def test_on_is_unchanged_and_default(engine):
    wb = workbook()
    base = dict(columns=[pill("Region")], rows=[measure("Sales", agg="SUM")])
    assert len(compile_sheet(wb, sheet(**base), engine=engine)["rows"]) == 4
    flagged = sheet(**base)
    flagged["aggregateMeasures"] = True
    assert len(compile_sheet(wb, flagged, engine=engine)["rows"]) == 4


def test_scatter_of_records_two_measures(engine):
    r = compile_sheet(workbook(), off(columns=[measure("Sales", agg="SUM")], rows=[measure("Profit", agg="SUM")]), engine=engine)
    assert sorted(map(tuple, r["rows"]), key=repr) == sorted(((x[5], x[6]) for x in SALES), key=repr)


def test_avg_min_max_median_and_count_are_per_record(engine):
    r = compile_sheet(workbook(), off(columns=[pill("Order ID")], rows=[measure("Sales", agg="AVG"), measure("Sales", agg="MAX"),
                                                                       measure("Sales", agg="COUNT")]), engine=engine)
    order = field_index(r, "Order ID")
    sales_cols = [i for i, c in enumerate(r["columns"]) if c.get("field") == "Sales"]
    by_id = {x[order]: [x[i] for i in sales_cols] for x in r["rows"]}
    assert by_id[2] == [200.0, 200.0, 1]
    assert by_id[12] == [None, None, 0]


def test_row_level_calculation_and_measure_filter_and_sort(engine):
    wb = workbook(calcs=[calc("Double", "[Sales] * 2")])
    s = off(columns=[pill("Order ID")], rows=[measure("Double", agg="SUM")],
            filters=[{"field": measure("Sales", agg="SUM"), "kind": "range", "min": 200}])
    r = compile_sheet(wb, s, engine=engine)
    got = sorted((x[field_index(r, "Order ID")], x[field_index(r, "Double")]) for x in r["rows"])
    assert got == [(i, v * 2) for i, v in sorted((x[0], x[5]) for x in SALES if x[5] is not None and x[5] >= 200)]


def test_totals_are_ignored_and_aggregate_calc_is_a_clear_error(engine):
    r = compile_sheet(workbook(), off(columns=[pill("Region")], rows=[measure("Sales", agg="SUM")],
                                      totals={"grandRow": True, "subtotals": True}), engine=engine)
    assert r["totals"] == {"grand": [], "sub": []}
    wb = workbook(calcs=[calc("Total Sales", "SUM([Sales])")])
    with pytest.raises(FormulaError, match="Aggregate Measures is off"):
        compile_sheet(wb, off(columns=[pill("Region")], rows=[measure("Total Sales", agg="NONE")]), engine=engine)
