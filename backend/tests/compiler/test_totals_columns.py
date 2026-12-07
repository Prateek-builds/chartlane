# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-totals-cols: grand and subtotal rows follow result.columns exactly (measure first, middle, last)."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import measure, pill, sheet, workbook

TOTALS = {"grandRow": True, "subtotals": True}

LAYOUTS = {
    "measure first": dict(columns=[measure("Sales", agg="SUM"), pill("Category"), pill("Region")], rows=[]),
    "measure middle": dict(columns=[pill("Category"), measure("Sales", agg="SUM"), pill("Region")], rows=[]),
    "measure last": dict(columns=[pill("Category"), pill("Region"), measure("Sales", agg="SUM")], rows=[]),
    "measure on rows": dict(columns=[pill("Category")], rows=[measure("Sales", agg="SUM"), pill("Region")]),
}


def compile_layout(engine, name, extra=None, totals=None):
    s = sheet(totals=dict(TOTALS, **(totals or {})), **LAYOUTS[name])
    s.update(extra or {})
    return compile_sheet(workbook(), s, engine=engine)


def by_category():
    out = {}
    for row in SALES:
        if row[5] is not None:
            out[row[2]] = out.get(row[2], 0) + row[5]
    return out


@pytest.mark.parametrize("name", list(LAYOUTS))
def test_every_totals_row_has_the_width_and_order_of_the_columns(engine, name):
    r = compile_layout(engine, name)
    width = len(r["columns"])
    measure_at = next(i for i, c in enumerate(r["columns"]) if c["role"] == "measure")
    dims = [i for i, c in enumerate(r["columns"]) if c["role"] == "dimension"]
    names = [c["name"] for c in r["columns"]]
    assert r["totals"]["grand"] and r["totals"]["sub"]
    grand = r["totals"]["grand"][0]
    assert len(grand) == width
    assert grand[measure_at] == pytest.approx(sum(by_category().values()))
    assert all(grand[i] is None for i in dims)            # a grand total has no member
    for row in r["totals"]["sub"]:
        assert len(row) == width
        category = row[names.index("Category")]
        assert category is not None and row[names.index("Region")] is None      # rolled up below Category
        assert row[measure_at] == pytest.approx(by_category()[category])


@pytest.mark.parametrize("name", list(LAYOUTS))
def test_totals_rows_read_by_column_name_match_the_detail_rows(engine, name):
    r = compile_layout(engine, name)
    names = [c["name"] for c in r["columns"]]
    sales = names.index("SUM(Sales)")
    detail_total = sum(row[sales] for row in r["rows"] if row[sales] is not None)
    assert r["totals"]["grand"][0][sales] == pytest.approx(detail_total)
    subtotal_sum = sum(row[sales] for row in r["totals"]["sub"])
    assert subtotal_sum == pytest.approx(detail_total)


def test_two_measures_and_a_table_calc_column_keep_their_own_positions(engine):
    s = sheet(columns=[measure("Profit", agg="SUM"), pill("Category"), measure("Sales", agg="SUM")], rows=[pill("Region")],
              totals=dict(TOTALS, aggregation="avg"))
    r = compile_sheet(workbook(), s, engine=engine)
    names = [c["name"] for c in r["columns"]]
    grand = r["totals"]["grand"][0]
    cells_sales, cells_profit = {}, {}
    for row in SALES:
        if row[5] is not None:
            cells_sales[(row[2], row[1])] = cells_sales.get((row[2], row[1]), 0) + row[5]
        if row[6] is not None:
            cells_profit[(row[2], row[1])] = cells_profit.get((row[2], row[1]), 0) + row[6]
    assert grand[names.index("SUM(Sales)")] == pytest.approx(sum(cells_sales.values()) / len(cells_sales))
    assert grand[names.index("SUM(Profit)")] == pytest.approx(sum(cells_profit.values()) / len(cells_profit))
    assert grand[names.index("Category")] is None


def test_a_table_calc_column_is_none_in_the_totals(engine):
    from .test_sheet import measure as m

    tc = dict(m("Sales", agg="SUM"), tableCalc={"type": "running_total", "computeUsing": "table_down"})
    s = sheet(columns=[pill("Category"), tc, m("Profit", agg="SUM")], rows=[], totals=TOTALS)
    r = compile_sheet(workbook(), s, engine=engine)
    names = [c["name"] for c in r["columns"]]
    tc_at = 1                                              # the shelf order: Category, the table calculation, Profit
    assert r["columns"][tc_at]["field"] == "Sales"
    grand = r["totals"]["grand"][0]
    assert len(grand) == len(names) and grand[tc_at] is None
    assert grand[names.index("SUM(Profit)")] == pytest.approx(sum(x[6] for x in SALES if x[6] is not None))


def test_the_an12_case_category_region_text_table_sales_on_columns_subtotals_avg(engine):
    """AN-12 in the client: Category > Region on Rows, SUM(Sales) on Columns, subtotals on, Total using Average.
    Each subtotal row carries its own Category member in the Category column and the average of that Category's marks."""
    s = sheet(columns=[measure("Sales", agg="SUM")], rows=[pill("Category"), pill("Region")],
              totals={"grandRow": True, "grandColumn": True, "subtotals": True, "aggregation": "avg"})
    r = compile_sheet(workbook(), s, engine=engine)
    names = [c["name"] for c in r["columns"]]
    cat, reg, val = names.index("Category"), names.index("Region"), names.index("SUM(Sales)")
    marks = {}
    for row in SALES:
        if row[5] is not None:
            marks[(row[2], row[1])] = marks.get((row[2], row[1]), 0) + row[5]
    detail = {(row[cat], row[reg]): row[val] for row in r["rows"] if row[val] is not None}
    assert detail == {k: pytest.approx(v) for k, v in marks.items()}

    subs = r["totals"]["sub"]
    assert len(subs) == len({c for c, _ in marks})
    for row in subs:
        assert len(row) == len(names) and row[reg] is None
        members = [v for (c, _), v in marks.items() if c == row[cat]]
        assert members and row[val] == pytest.approx(sum(members) / len(members))
    assert {row[cat] for row in subs} == {c for c, _ in marks}
    grand = r["totals"]["grand"][0]
    assert len(grand) == len(names) and grand[cat] is None and grand[reg] is None
    assert grand[val] == pytest.approx(sum(marks.values()) / len(marks))
