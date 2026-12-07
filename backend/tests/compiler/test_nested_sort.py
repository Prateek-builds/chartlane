# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SO-07/SO-04: nested vs non-nested sort of an inner dimension, and manual order lists per parent."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook


def sort(nested=None, direction="desc", measure_pill=None, **extra):
    entry = {"field": "Category", "by": "field", "pill": measure_pill or measure("Sales", agg="SUM"),
             "direction": direction, "order": []}
    if nested is not None:
        entry["nested"] = nested
    entry.update(extra)
    return entry


def view(entries, columns=None):
    return sheet(columns=columns or [pill("Region"), pill("Category")], rows=[measure("Sales", agg="SUM")], sort=entries)


def pairs(result):
    r, c, v = (field_index(result, n) for n in ("Region", "Category", "Sales"))
    return [(row[r], row[c], row[v]) for row in result["rows"]]


def cell(index=5):
    cells = {}
    for row in SALES:
        if row[index] is not None:
            cells[(row[1], row[2])] = cells.get((row[1], row[2]), 0) + row[index]
    return cells


def overall(index=5):
    totals = {}
    for (_, category), value in cell(index).items():
        totals[category] = totals.get(category, 0) + value
    return totals


def test_nested_sorts_within_each_parent(engine):
    for flag in (True, None):          # nested is the default
        rows = pairs(compile_sheet(workbook(), view([sort(flag)]), engine=engine))
        regions = [r for r, _, _ in rows]
        assert regions == sorted(regions)                                       # each parent's members are together
        for region in set(regions):
            values = [v for r, _, v in rows if r == region and v is not None]       # NULL marks sort last
            assert values == sorted(values, reverse=True)


def test_non_nested_sorts_by_the_overall_value_so_members_keep_one_position(engine):
    rows = pairs(compile_sheet(workbook(), view([sort(False)]), engine=engine))
    total = overall()
    expected = sorted(rows, key=lambda row: (-total[row[1]], row[1]))
    assert [(r[1]) for r in rows] == [r[1] for r in expected]
    # in every pane (region) the members appear in the overall order
    order = sorted(total, key=lambda c: -total[c])
    for region in {r for r, _, _ in rows}:
        members = [c for r, c, _ in rows if r == region]
        assert members == [c for c in order if c in members]


def test_non_nested_ascending_and_not_the_same_as_nested(engine):
    asc = pairs(compile_sheet(workbook(), view([sort(False, "asc")]), engine=engine))
    total = overall()
    assert [r[1] for r in asc] == sorted((r[1] for r in asc), key=lambda c: (total[c], c))
    nested = [r[:2] for r in pairs(compile_sheet(workbook(), view([sort(True)]), engine=engine))]
    flat = [r[:2] for r in pairs(compile_sheet(workbook(), view([sort(False)]), engine=engine))]
    assert nested != flat


def test_non_nested_avg_is_the_true_average_not_an_average_of_averages(engine):
    avg = measure("Profit", agg="AVG")
    s = sheet(columns=[pill("Region"), pill("Category")], rows=[avg], sort=[sort(False, measure_pill=avg)])
    rows = compile_sheet(workbook(), s, engine=engine)
    got = []
    for row in rows["rows"]:
        if row[field_index(rows, "Category")] not in got:
            got.append(row[field_index(rows, "Category")])
    values = {}
    for row in SALES:
        if row[6] is not None:
            values.setdefault(row[2], []).append(row[6])
    assert got == sorted(values, key=lambda c: -(sum(values[c]) / len(values[c])))


def test_non_nested_with_a_measure_that_cannot_be_combined_is_a_clear_error(engine):
    with pytest.raises(ValueError, match="non-nested sort"):
        compile_sheet(workbook(), view([sort(False, measure_pill=measure("Sales", agg="MEDIAN"))]), engine=engine)


def test_a_single_dimension_is_unaffected_by_the_flag(engine):
    a = compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")],
                                        sort=[sort(False)]), engine=engine)["rows"]
    b = compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")],
                                        sort=[sort(True)]), engine=engine)["rows"]
    assert a == b


PER_PARENT = {"East": ["Technology", "Furniture"], "West": ["Office", "Furniture"], "South": ["Furniture", "Technology", "Office"]}


def test_manual_order_lists_per_parent(engine):
    entry = {"field": "Category", "by": "manual", "pill": None, "direction": "asc", "order": [], "orders": PER_PARENT,
             "parent": "Region"}
    rows = pairs(compile_sheet(workbook(), view([entry]), engine=engine))
    for region, listed in PER_PARENT.items():
        members = [c for r, c, _ in rows if r == region]
        assert members == [c for c in listed if c in members] + [c for c in members if c not in listed]
    assert [r for r, _, _ in rows] == sorted(r for r, _, _ in rows)


def test_manual_per_parent_defaults_to_the_nearest_parent_and_needs_one(engine):
    entry = {"field": "Category", "by": "manual", "pill": None, "direction": "asc", "order": [], "orders": PER_PARENT}
    rows = pairs(compile_sheet(workbook(), view([entry]), engine=engine))
    assert [c for r, c, _ in rows if r == "East"] == ["Technology", "Furniture"]
    with pytest.raises(ValueError, match="parent dimension"):
        compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales", agg="SUM")], sort=[entry]), engine=engine)


def test_an_explicit_sort_of_the_parent_comes_first(engine):
    parent = {"field": "Region", "by": "field", "pill": measure("Sales", agg="SUM"), "direction": "desc", "order": []}
    rows = pairs(compile_sheet(workbook(), view([parent, sort(True)]), engine=engine))
    totals = {}
    for (region, _), v in cell().items():
        totals[region] = totals.get(region, 0) + v
    seen = []
    for r, _, _ in rows:
        if r not in seen:
            seen.append(r)
    assert [totals[r] for r in seen] == sorted(totals.values(), reverse=True)        # East and West tie, so compare values


@pytest.mark.parametrize("dialect", ["postgres", "trino", "mysql"])
def test_non_nested_sql_transpiles_to_every_dialect(engine, dialect):
    import sqlglot

    sql = compile_sheet(workbook(), view([sort(False)]), engine=engine)["sql"]
    assert "OVER (PARTITION BY" in sql
    out = sqlglot.transpile(sql, read="duckdb", write=dialect)[0]
    assert "OVER (PARTITION BY" in out
