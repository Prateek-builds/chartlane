# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-select-2: the "tuples" filter (Keep Only / Exclude of exact combinations of dimension members)."""
from dataclasses import replace

import pytest

from tests.conftest import SALES
from chartlane.compiler.dialects import render
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.filters import build_filters
from chartlane.compiler.sheet import compile_sheet

from .test_filters import ALL_IDS, _run_ids
from .test_sheet import field_index, measure, pill, sheet, workbook

# order id -> (Region, Category)
PAIRS = {row[0]: (row[1], row[2]) for row in SALES}
NULL_NORTH = {"Nullable Region": "IF [Region] = 'North' THEN NULL ELSE [Region] END"}


def tuples(fields, rows, exclude=False, context=False):
    return {"kind": "tuples", "fields": fields, "tuples": rows, "exclude": exclude, "context": context}


def oracle(rows, exclude, key=lambda pair: pair):
    wanted = {tuple(r) for r in rows}
    return [i for i in ALL_IDS if (key(PAIRS[i]) in wanted) != exclude]


@pytest.mark.parametrize("exclude", [False, True])
@pytest.mark.parametrize("rows", [
    [["East", "Furniture"]],
    [["East", "Furniture"], ["West", "Office"], ["South", "Technology"]],
    [["East", "Office"]],          # a combination that exists in the data only as East/Furniture and East/Technology
    [["East", "Furniture"], ["East", "Furniture"]],   # duplicates change nothing
    [],
])
def test_keep_only_and_exclude_remove_exactly_the_combinations(engine, sales_ctx, rows, exclude):
    plan = build_filters([tuples(["Region", "Category"], rows, exclude)], sales_ctx, "ctxf", {})
    assert len(plan.dimension) == 1 and not plan.context and not plan.measure
    assert _run_ids(engine, plan) == oracle(rows, exclude)


def test_exclude_is_not_two_independent_excludes(engine, sales_ctx):
    # excluding East+Furniture keeps East+Technology and West+Furniture, which two single-field excludes would lose
    plan = build_filters([tuples(["Region", "Category"], [["East", "Furniture"]], True)], sales_ctx, "ctxf", {})
    ids = _run_ids(engine, plan)
    assert 3 in ids and 4 in ids and 1 not in ids and 2 not in ids


@pytest.mark.parametrize("exclude", [False, True])
@pytest.mark.parametrize("rows", [
    [[None, "Furniture"]],
    [[None, "Office"], ["East", "Furniture"]],
    [["North", "Office"]],         # the member the calc turns into NULL: no row has that Nullable Region
])
def test_null_members_match_null_and_exclude_keeps_other_rows(engine, sales_ctx, rows, exclude):
    ctx = replace(sales_ctx, calcs=NULL_NORTH)
    plan = build_filters([tuples(["Nullable Region", "Category"], rows, exclude)], ctx, "ctxf", {})
    nullable = lambda pair: (None if pair[0] == "North" else pair[0], pair[1])
    assert _run_ids(engine, plan) == oracle(rows, exclude, nullable)


def test_three_fields_and_numeric_and_date_members(engine, sales_ctx):
    rows = [["East", "Furniture", "Consumer"], ["North", "Office", "Consumer"]]
    plan = build_filters([tuples(["Region", "Category", "Segment"], rows)], sales_ctx, "ctxf", {})
    assert _run_ids(engine, plan) == [i for i in ALL_IDS if (PAIRS[i] + (SALES[i - 1][3],)) in {tuple(r) for r in rows}]
    plan = build_filters([tuples(["Order ID", "Order Date"], [[2, "2023-02-11"], [3, "2000-01-01"], [4, "2023-02-11"]])],
                         sales_ctx, "ctxf", {})
    assert _run_ids(engine, plan) == [2]


def test_fields_can_be_pills_and_single_field_works(engine, sales_ctx):
    pills = [{"field": "Region", "agg": "NONE", "discrete": True}, "Category"]
    plan = build_filters([tuples(pills, [["West", "Office"]])], sales_ctx, "ctxf", {})
    assert _run_ids(engine, plan) == oracle([["West", "Office"]], False)
    plan = build_filters([tuples(["Region"], [["East"], ["West"]], True)], sales_ctx, "ctxf", {})
    assert _run_ids(engine, plan) == [i for i in ALL_IDS if PAIRS[i][0] not in ("East", "West")]


def test_context_flag_and_combination_with_other_filters(engine, sales_ctx):
    plan = build_filters([tuples(["Region", "Category"], [["East", "Furniture"]], context=True)], sales_ctx, "ctxf", {})
    assert len(plan.context) == 1 and not plan.dimension
    both = build_filters(
        [tuples(["Region", "Category"], [["East", "Furniture"], ["West", "Office"]]),
         {"field": {"field": "Region", "agg": "NONE", "discrete": True}, "kind": "categorical", "values": ["East"]}],
        sales_ctx, "ctxf", {})
    assert _run_ids(engine, both) == oracle([["East", "Furniture"]], False)


@pytest.mark.parametrize("bad,message", [
    ({"fields": [], "tuples": []}, "non-empty fields"),
    ({"fields": ["Region", "Category"], "tuples": [["East"]]}, "one value per field"),
    ({"fields": ["Region"], "tuples": "East"}, "must be a list"),
    ({"fields": ["Sales"], "tuples": [[1.0]]}, None),
])
def test_bad_tuples_are_clear_errors(sales_ctx, bad, message):
    spec = dict({"kind": "tuples", "exclude": False}, **bad)
    if message is None:   # a measure is a row-level value here, so it is accepted like a selection
        build_filters([spec], sales_ctx, "ctxf", {})
        return
    with pytest.raises(FormulaError, match=message):
        build_filters([spec], sales_ctx, "ctxf", {})


@pytest.mark.parametrize("dialect", ["duckdb", "postgres", "trino", "mysql", "exasol"])
@pytest.mark.parametrize("exclude", [False, True])
def test_renders_on_every_dialect_without_tuple_in(sales_ctx, dialect, exclude):
    plan = build_filters([tuples(["Region", "Category"], [["East", "Furniture"], [None, "Office"]], exclude)],
                         sales_ctx, "ctxf", {})
    text = render(plan.dimension[0], dialect)
    assert "IN (" not in text.upper() and "IS NULL" in text.upper()
    assert "OR" in text.upper() and text.upper().count("AND") >= 2


def test_a_long_selection_does_not_recurse_deeply(engine, sales_ctx):
    rows = [["R%d" % i, "C%d" % i] for i in range(3000)] + [["East", "Furniture"]]
    plan = build_filters([tuples(["Region", "Category"], rows)], sales_ctx, "ctxf", {})
    assert _run_ids(engine, plan) == oracle([["East", "Furniture"]], False)


def test_through_compile_sheet_keep_only_and_exclude(engine):
    wb = workbook()
    base = dict(columns=[pill("Region"), pill("Category")], rows=[measure("Sales", agg="SUM")])
    keep = compile_sheet(wb, sheet(filters=[tuples(["Region", "Category"], [["East", "Furniture"], ["West", "Office"]])],
                                   **base), engine=engine)
    r, c = field_index(keep, "Region"), field_index(keep, "Category")
    assert sorted((row[r], row[c]) for row in keep["rows"]) == [("East", "Furniture"), ("West", "Office")]
    drop = compile_sheet(wb, sheet(filters=[tuples(["Region", "Category"], [["East", "Furniture"]], True)], **base),
                         engine=engine)
    got = {(row[r], row[c]) for row in drop["rows"]}
    assert ("East", "Furniture") not in got and ("East", "Technology") in got and ("West", "Furniture") in got


def test_a_5000_tuple_selection_survives_every_dialect_render_of_the_sql_text(engine):
    """Live databases: the dialect renderer re-parses the SQL text, so a long OR chain must not come back left-deep (RecursionError)."""
    rows = [["R%d" % i, "C%d" % i] for i in range(5000)] + [["East", "Furniture"]]
    sql = compile_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales", agg="SUM")],
                                          filters=[tuples(["Region", "Category"], rows)]), engine=engine)["sql"]
    for dialect in ("postgres", "trino", "mysql", "exasol"):
        out = render(sql, dialect)
        assert "R4999" in out and "East" in out, dialect
