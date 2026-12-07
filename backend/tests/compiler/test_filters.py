# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from dataclasses import replace

import pytest

from chartlane.compiler.filters import build_filters


ALL_IDS = list(range(1, 13))
TOP_TWO_CATEGORY_IDS = [1, 2, 3, 4, 5, 8, 9, 11, 12]
TECHNOLOGY_IDS = [3, 5, 8, 11]


def _dim(name, date=None):
    pill = {"field": name, "agg": "NONE", "discrete": True}
    if date is not None:
        pill["date"] = date
    return pill


def _measure(name, agg="SUM"):
    return {"field": name, "agg": agg}


def _categorical(name, values, exclude=False, context=False):
    return {
        "field": _dim(name),
        "kind": "categorical",
        "values": values,
        "exclude": exclude,
        "context": context,
    }


def _range(pill, minimum=None, maximum=None, context=False):
    return {
        "field": pill,
        "kind": "range",
        "min": minimum,
        "max": maximum,
        "context": context,
    }


def _relative(unit, last, anchor, include_current):
    return {
        "field": _dim("Order Date"),
        "kind": "relative_date",
        "relative": {
            "unit": unit,
            "last": last,
            "anchor": anchor,
            "includeCurrent": include_current,
        },
    }


def _top(n=None, n_param=None, direction="top", context=False):
    top = {
        "by": _measure("Sales"),
        "direction": direction,
    }
    if n is not None:
        top["n"] = n
    if n_param is not None:
        top["nParam"] = n_param
    return {
        "field": _dim("Category"),
        "kind": "top",
        "top": top,
        "context": context,
    }


def _condition(name, formula, context=False):
    return {
        "field": _dim(name),
        "kind": "condition",
        "condition": formula,
        "context": context,
    }


def _where(expressions):
    if not expressions:
        return ""
    return " WHERE " + " AND ".join(
        "({})".format(condition.sql(dialect="duckdb"))
        for condition in expressions
    )


def _having(expressions):
    if not expressions:
        return ""
    return " HAVING " + " AND ".join(
        "({})".format(condition.sql(dialect="duckdb"))
        for condition in expressions
    )


def _run_ids(engine, plan):
    sql = (
        "WITH base AS (SELECT * FROM {relation}), "
        "ctxf AS (SELECT * FROM base{context}) "
        'SELECT "Order ID" FROM ctxf{dimension} ORDER BY "Order ID"'
    ).format(
        relation=engine.relation,
        context=_where(plan.context),
        dimension=_where(plan.dimension),
    )
    _, rows = engine.execute(sql)
    return [row[0] for row in rows]


def _run_category_totals(engine, plan):
    sql = (
        "WITH base AS (SELECT * FROM {relation}), "
        "ctxf AS (SELECT * FROM base{context}) "
        "SELECT Category, SUM(Sales) AS total FROM ctxf{dimension} "
        "GROUP BY Category{having} ORDER BY Category"
    ).format(
        relation=engine.relation,
        context=_where(plan.context),
        dimension=_where(plan.dimension),
        having=_having(plan.measure),
    )
    _, rows = engine.execute(sql)
    return [(row[0], row[1]) for row in rows]


@pytest.mark.parametrize(
    "values,exclude,expected",
    [
        (["East", "West"], False, [1, 2, 3, 4, 5, 6]),
        (["East"], False, [1, 2, 3]),
        (["East"], True, list(range(4, 13))),
        ([], False, []),
        ([], True, ALL_IDS),
    ],
)
def test_categorical_include_exclude_and_empty(
    engine, sales_ctx, values, exclude, expected
):
    plan = build_filters(
        [_categorical("Region", values, exclude=exclude)],
        sales_ctx,
        "ctxf",
        {},
    )
    assert len(plan.dimension) == 1
    assert not plan.context
    assert not plan.measure
    assert _run_ids(engine, plan) == expected


@pytest.mark.parametrize(
    "values,exclude,expected",
    [
        ([None], False, [10, 11, 12]),
        (["East", None], False, [1, 2, 3, 10, 11, 12]),
        (["East"], True, list(range(4, 13))),
        (["East", None], True, [4, 5, 6, 7, 8, 9]),
    ],
)
def test_categorical_is_null_aware(
    engine, sales_ctx, values, exclude, expected
):
    ctx = replace(
        sales_ctx,
        calcs={
            "Nullable Region": (
                "IF [Region] = 'North' THEN NULL ELSE [Region] END"
            )
        },
    )
    plan = build_filters(
        [_categorical("Nullable Region", values, exclude=exclude)],
        ctx,
        "ctxf",
        {},
    )
    assert _run_ids(engine, plan) == expected


@pytest.mark.parametrize(
    "minimum,maximum,expected",
    [
        ("2024-01-01", None, [7, 8, 9, 10, 11, 12]),
        (None, "2023-12-31", [1, 2, 3, 4, 5, 6]),
        ("2023-02-01", "2023-03-31", [2, 3, 4, 5]),
        (None, None, ALL_IDS),
    ],
)
def test_date_range_open_closed_and_empty(
    engine, sales_ctx, minimum, maximum, expected
):
    plan = build_filters(
        [_range(_dim("Order Date"), minimum, maximum)],
        sales_ctx,
        "ctxf",
        {},
    )
    expected_conditions = 0 if minimum is None and maximum is None else 1
    assert len(plan.dimension) == expected_conditions
    if plan.dimension:
        assert "DATE" in plan.dimension[0].sql(dialect="duckdb")
    assert _run_ids(engine, plan) == expected


@pytest.mark.parametrize(
    "date_spec,minimum,maximum,expected",
    [
        ({"part": "month", "mode": "part"}, 2, 3, [2, 3, 4, 5, 9]),
        (
            {"part": "month", "mode": "trunc"},
            "2024-01-01",
            "2024-01-31",
            [7, 8],
        ),
    ],
)
def test_range_uses_date_part_or_truncation_expression(
    engine, sales_ctx, date_spec, minimum, maximum, expected
):
    pill = _dim("Order Date", date=date_spec)
    plan = build_filters(
        [_range(pill, minimum, maximum)], sales_ctx, "ctxf", {}
    )
    assert _run_ids(engine, plan) == expected


def test_datetime_range_casts_iso_bounds_to_timestamp(engine, sales_ctx):
    fields = dict(sales_ctx.fields)
    fields["Order Date"] = "datetime"
    ctx = replace(sales_ctx, fields=fields)
    plan = build_filters(
        [_range(_dim("Order Date"), "2024-01-01", None)],
        ctx,
        "ctxf",
        {},
    )
    assert "TIMESTAMP" in plan.dimension[0].sql(dialect="duckdb")
    assert _run_ids(engine, plan) == [7, 8, 9, 10, 11, 12]


@pytest.mark.parametrize(
    "unit,last,anchor,include_current,expected",
    [
        ("month", 2, "2024-02-14", True, [7, 8, 9]),
        ("month", 2, "2024-02-14", False, [7, 8]),
        ("year", 1, "2024-06-18", True, [7, 8, 9, 10, 11, 12]),
        ("year", 1, "2024-06-18", False, [1, 2, 3, 4, 5, 6]),
        ("day", 7, "2024-06-18", True, [12]),
    ],
)
def test_relative_date_with_explicit_iso_anchor(
    engine, sales_ctx, unit, last, anchor, include_current, expected
):
    plan = build_filters(
        [_relative(unit, last, anchor, include_current)],
        sales_ctx,
        "ctxf",
        {},
    )
    assert _run_ids(engine, plan) == expected


def test_relative_date_today_uses_current_date(engine, sales_ctx):
    plan = build_filters(
        [_relative("year", 200, "today", True)],
        sales_ctx,
        "ctxf",
        {},
    )
    assert "CURRENT_DATE" in plan.dimension[0].sql(dialect="duckdb")
    assert _run_ids(engine, plan) == ALL_IDS


@pytest.mark.parametrize(
    "n,direction,expected",
    [
        (2, "top", TOP_TWO_CATEGORY_IDS),
        (1, "bottom", [6, 7, 10]),
        (0, "top", []),
    ],
)
def test_top_bottom_and_zero(engine, sales_ctx, n, direction, expected):
    plan = build_filters(
        [_top(n=n, direction=direction)], sales_ctx, "ctxf", {}
    )
    sql = plan.dimension[0].sql(dialect="duckdb")
    assert 'FROM "ctxf"' in sql
    assert _run_ids(engine, plan) == expected


@pytest.mark.parametrize(
    "parameter_values,configured_value,expected",
    [
        ({"Top N": 1}, 3, TECHNOLOGY_IDS),
        ({}, 2, TOP_TWO_CATEGORY_IDS),
    ],
)
def test_top_n_param_values_then_ctx_params(
    engine, sales_ctx, parameter_values, configured_value, expected
):
    ctx = replace(
        sales_ctx, params={"Top N": ("integer", configured_value)}
    )
    plan = build_filters(
        [_top(n_param="Top N")], ctx, "ctxf", parameter_values
    )
    assert _run_ids(engine, plan) == expected


def test_dimension_top_reads_rows_after_context(engine, sales_ctx):
    plan = build_filters(
        [
            _categorical("Region", ["North"], context=True),
            _top(n=2),
        ],
        sales_ctx,
        "ctxf",
        {},
    )
    assert len(plan.context) == 1
    assert len(plan.dimension) == 1
    assert 'FROM "ctxf"' in plan.dimension[0].sql(dialect="duckdb")
    # Within North, Technology and Office outrank the NULL Furniture sum.
    assert _run_ids(engine, plan) == [10, 11]


def test_context_top_reads_base_relation(engine, sales_ctx):
    plan = build_filters(
        [
            _categorical("Region", ["North"], context=True),
            _top(n=2, context=True),
        ],
        sales_ctx,
        "ctxf",
        {},
        base_rel="base",
    )
    assert len(plan.context) == 2
    assert not plan.dimension
    top_sql = plan.context[1].sql(dialect="duckdb")
    assert 'FROM "base"' in top_sql
    assert 'FROM "ctxf"' not in top_sql
    # Globally, Technology and Furniture are the top two categories.
    assert _run_ids(engine, plan) == [11, 12]


@pytest.mark.parametrize(
    "name,formula,expected",
    [
        ("Category", "SUM([Sales]) > 500", TOP_TWO_CATEGORY_IDS),
        ("Region", "SUM([Sales]) > 500", [1, 2, 3, 4, 5, 6, 7, 8, 9]),
        ("Category", "SUM([Profit]) > 100", TECHNOLOGY_IDS),
    ],
)
def test_condition_on_aggregate(engine, sales_ctx, name, formula, expected):
    plan = build_filters(
        [_condition(name, formula)], sales_ctx, "ctxf", {}
    )
    assert 'FROM "ctxf"' in plan.dimension[0].sql(dialect="duckdb")
    assert _run_ids(engine, plan) == expected


def test_dimension_condition_reads_rows_after_context(engine, sales_ctx):
    plan = build_filters(
        [
            _categorical("Region", ["North"], context=True),
            _condition("Category", "SUM([Sales]) > 100"),
        ],
        sales_ctx,
        "ctxf",
        {},
    )
    assert _run_ids(engine, plan) == [11]


def test_context_condition_reads_base_relation(engine, sales_ctx):
    plan = build_filters(
        [
            _categorical("Region", ["North"], context=True),
            _condition(
                "Category", "SUM([Sales]) > 500", context=True
            ),
        ],
        sales_ctx,
        "ctxf",
        {},
        base_rel="base",
    )
    condition_sql = plan.context[1].sql(dialect="duckdb")
    assert 'FROM "base"' in condition_sql
    assert 'FROM "ctxf"' not in condition_sql
    assert _run_ids(engine, plan) == [11, 12]


@pytest.mark.parametrize(
    "minimum,maximum,expected",
    [
        (1000, None, [("Technology", 1450.0)]),
        (None, 600, [("Furniture", 570.0), ("Office", 190.0)]),
        (200, 600, [("Furniture", 570.0)]),
        (
            None,
            None,
            [
                ("Furniture", 570.0),
                ("Office", 190.0),
                ("Technology", 1450.0),
            ],
        ),
    ],
)
def test_measure_range_becomes_having_condition(
    engine, sales_ctx, minimum, maximum, expected
):
    plan = build_filters(
        [_range(_measure("Sales"), minimum, maximum)],
        sales_ctx,
        "ctxf",
        {},
    )
    assert not plan.context
    assert not plan.dimension
    assert len(plan.measure) == (
        0 if minimum is None and maximum is None else 1
    )
    assert _run_category_totals(engine, plan) == expected


@pytest.mark.parametrize(
    "selection,expected",
    [
        ({"Region": ["East", "South"]}, [1, 2, 3, 7, 8, 9]),
        (
            {"Region": ["East", "West"], "Category": ["Technology"]},
            [3, 5],
        ),
        ({"Region": []}, []),
        ({"Order ID": [2, 3]}, [2, 3]),
    ],
)
def test_selection_adds_categorical_dimension_filters(
    engine, sales_ctx, selection, expected
):
    plan = build_filters(
        [], sales_ctx, "ctxf", {}, selection=selection
    )
    assert len(plan.dimension) == len(selection)
    assert not plan.context
    assert not plan.measure
    assert _run_ids(engine, plan) == expected


def test_selection_combines_with_existing_filters(engine, sales_ctx):
    plan = build_filters(
        [_categorical("Category", ["Furniture"])],
        sales_ctx,
        "ctxf",
        {},
        selection={"Region": ["West", "South"]},
    )
    assert len(plan.dimension) == 2
    assert _run_ids(engine, plan) == [4, 9]


def test_context_dimension_and_measure_routing(engine, sales_ctx):
    plan = build_filters(
        [
            _categorical("Region", ["East"], context=True),
            _categorical("Category", ["Furniture"]),
            _range(_measure("Sales"), minimum=250),
        ],
        sales_ctx,
        "ctxf",
        {},
    )
    assert len(plan.context) == 1
    assert len(plan.dimension) == 1
    assert len(plan.measure) == 1
    assert _run_category_totals(engine, plan) == [("Furniture", 300.0)]
