# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""AN-12: Total Using (sheet-wide, per measure, with Measure Values) reaches the grand and sub totals."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook

REGIONS = {}
for row in SALES:
    REGIONS.setdefault(row[1], []).append(row)


def marks(index, regions=None):
    """The displayed values: Sales (or Profit) per Region x Category, as the view shows them."""
    cells = {}
    for row in SALES:
        if row[index] is not None and (regions is None or row[1] in regions):
            cells[(row[1], row[2])] = cells.get((row[1], row[2]), 0) + row[index]
    return cells


def view(totals, rows=None, columns=None, **kw):
    return sheet(columns=columns or [pill("Region"), pill("Category")],
                 rows=rows or [measure("Sales", agg="SUM"), measure("Profit", agg="SUM")],
                 totals=dict({"grandRow": True, "subtotals": True}, **totals), **kw)


def grand(r):
    """The grand total's measure values, in column order (a totals row has the layout of a detail row)."""
    return [v for v, c in zip(r["totals"]["grand"][0], r["columns"]) if c["role"] == "measure"]


def test_sheet_wide_average_is_the_average_of_the_marks(engine):
    r = compile_sheet(workbook(), view({"aggregation": "avg"}), engine=engine)
    sales, profit = marks(5), marks(6)
    assert grand(r) == [pytest.approx(sum(sales.values()) / len(sales)), pytest.approx(sum(profit.values()) / len(profit))]
    east = [v for (g, _), v in sales.items() if g == "East"]
    sub = {row[0]: row for row in r["totals"]["sub"]}
    assert sub["East"][2] == pytest.approx(sum(east) / len(east))


def test_auto_and_sum_are_the_plain_totals(engine):
    plain = grand(compile_sheet(workbook(), view({}), engine=engine))
    assert plain == [pytest.approx(sum(marks(5).values())), pytest.approx(sum(marks(6).values()))]
    assert grand(compile_sheet(workbook(), view({"aggregation": "Sum"}), engine=engine)) == plain


def test_per_measure_total_using_on_the_pill(engine):
    rows = [dict(measure("Sales", agg="SUM"), totalUsing="avg"), measure("Profit", agg="SUM")]
    r = compile_sheet(workbook(), view({}, rows=rows), engine=engine)
    assert grand(r) == [pytest.approx(sum(marks(5).values()) / len(marks(5))), pytest.approx(sum(marks(6).values()))]


def test_per_measure_total_using_map_beats_the_sheet_wide_mode(engine):
    r = compile_sheet(workbook(), view({"aggregation": "avg", "aggregations": {"Profit": "max", "SUM(Sales)": "min"}}),
                      engine=engine)
    sales, profit = marks(5), marks(6)
    assert grand(r) == [pytest.approx(min(sales.values())), pytest.approx(max(profit.values()))]


def test_pill_setting_alone_enables_the_recompute_and_auto_on_a_pill_keeps_the_sum(engine):
    rows = [dict(measure("Sales", agg="SUM"), totalUsing="auto"), dict(measure("Profit", agg="SUM"), totalUsing="Average")]
    r = compile_sheet(workbook(), view({}, rows=rows), engine=engine)
    assert grand(r) == [pytest.approx(sum(marks(5).values())), pytest.approx(sum(marks(6).values()) / len(marks(6)))]


def test_measure_values_totals_use_each_measures_setting(engine):
    # Measure Values unpivots the columns, so its totals stay one value per measure, in measure order
    mv = {"field": ":Measure Values", "agg": "NONE"}
    s = sheet(columns=[pill("Region")], rows=[mv], measure_values=[measure("Sales", agg="SUM"), measure("Profit", agg="SUM")],
              totals={"grandRow": True, "aggregation": "avg"})
    r = compile_sheet(workbook(), s, engine=engine)
    by_region_sales, by_region_profit = {}, {}
    for row in SALES:
        if row[5] is not None:
            by_region_sales[row[1]] = by_region_sales.get(row[1], 0) + row[5]
        if row[6] is not None:
            by_region_profit[row[1]] = by_region_profit.get(row[1], 0) + row[6]
    assert r["totals"]["grand"][0] == [pytest.approx(sum(by_region_sales.values()) / len(by_region_sales)),
                        pytest.approx(sum(by_region_profit.values()) / len(by_region_profit))]
    s["totals"] = {"grandRow": True}
    plain = compile_sheet(workbook(), s, engine=engine)
    assert plain["totals"]["grand"][0] == [pytest.approx(sum(by_region_sales.values())), pytest.approx(sum(by_region_profit.values()))]


def test_unknown_mode_is_an_error(engine):
    with pytest.raises(ValueError, match="Unknown totals aggregation"):
        compile_sheet(workbook(), view({"aggregation": "median"}), engine=engine)
