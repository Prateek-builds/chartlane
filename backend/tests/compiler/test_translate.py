# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime as dt

import pytest

from chartlane.compiler.errors import FormulaError
from chartlane.compiler.translate import translate_formula


SCALAR_CASES = [
    ("[Sales] + [Profit]", 110.0, "real"),
    ("[Sales] - [Profit]", 90.0, "real"),
    ("[Sales] * [Quantity]", 100.0, "real"),
    ("[Quantity] + 2", 3, "integer"),
    ("([Quantity] + 1) * 3", 6, "integer"),
    ("[Sales] / [Quantity]", 100.0, "real"),
    ("[Sales] / 0", None, "real"),
    ("10 / (5 - 5)", None, "real"),
    ("[Quantity] % 2", 1, "integer"),
    ("2 ^ 3", 8.0, "real"),
    ("'Order: ' + [Region]", "Order: East", "string"),
    ("[Region] + '/' + [Category]", "East/Furniture", "string"),
    (
        "IF [Sales] > 150 THEN 'big' ELSE 'small' END",
        "small",
        "string",
    ),
    (
        "IF [Sales] > 150 THEN 'big' "
        "ELSEIF [Sales] >= 100 THEN 'medium' ELSE 'small' END",
        "medium",
        "string",
    ),
    ("IF FALSE THEN 1 ELSE NULL END", None, "integer"),
    ("IF TRUE THEN 1 ELSE 2.5 END", 1.0, "real"),
    (
        "CASE [Region] WHEN 'East' THEN 'E' "
        "WHEN 'West' THEN 'W' ELSE 'Other' END",
        "E",
        "string",
    ),
    (
        "CASE WHEN [Sales] >= 100 THEN 'yes' ELSE 'no' END",
        "yes",
        "string",
    ),
    (
        "CASE [Category] WHEN 'Office' THEN 1 "
        "WHEN 'Technology' THEN 2 ELSE 3 END",
        3,
        "integer",
    ),
    ("[Region] IN ('East', 'West')", True, "boolean"),
    ("[Region] NOT IN ('East', 'West')", False, "boolean"),
    ("NOT ([Region] = 'East')", False, "boolean"),
    ("[Sales] > 50 AND [Profit] > 0", True, "boolean"),
    (
        "[Region] = 'West' OR [Category] = 'Furniture'",
        True,
        "boolean",
    ),
    ("[Order Date] + 7", dt.date(2023, 1, 12), "date"),
    ("[Order Date] - 5", dt.date(2022, 12, 31), "date"),
    ("-[Quantity] + 5", 4, "integer"),
    ("[Quantity] != 2", True, "boolean"),
    ("NULL", None, "null"),
    ("TRUE", True, "boolean"),
]


def _assert_value(actual, expected):
    if isinstance(expected, float):
        assert actual == pytest.approx(expected)
    else:
        assert actual == expected


def _run(engine, ctx, formula):
    typed = translate_formula(formula, ctx)
    expression = typed.sql.sql(dialect="duckdb")
    _, rows = engine.execute(
        'SELECT {} AS value FROM sales ORDER BY "Order ID"'.format(expression)
    )
    assert rows
    return rows[0][0], typed


@pytest.mark.parametrize("formula,expected,expected_type", SCALAR_CASES)
def test_scalar_formulas(engine, sales_ctx, formula, expected, expected_type):
    actual, typed = _run(engine, sales_ctx, formula)
    _assert_value(actual, expected)
    assert typed.type == expected_type
    assert not typed.is_agg


def test_nested_calcs_execute_and_collect_dependencies(engine, sales_ctx):
    sales_ctx.calcs.update(
        {
            "Net Sales": "[Sales] + [Profit]",
            "Double Net": "([Net Sales]) * 2",
            "Margin": (
                "IF [Sales] <> 0 THEN [Profit] / [Sales] ELSE 0 END"
            ),
            "Qty Plus One": "[Quantity] + 1",
            "Qty Score": "[Qty Plus One] ^ 2",
            "Region Label": "[Region] + ': ' + [Category]",
        }
    )
    cases = [
        ("[Double Net]", 220.0, "real"),
        ("[double net] + 5", 225.0, "real"),
        ("[Margin]", 0.1, "real"),
        ("[Qty Score]", 4.0, "real"),
        ("[Region Label]", "East: Furniture", "string"),
    ]
    for formula, expected, expected_type in cases:
        actual, typed = _run(engine, sales_ctx, formula)
        _assert_value(actual, expected)
        assert typed.type == expected_type

    _, typed = _run(engine, sales_ctx, "[Double Net]")
    assert typed.deps == {"Sales", "Profit"}

    actual, typed = _run(engine, sales_ctx, "[sales] + 1")
    assert actual == pytest.approx(101.0)
    assert typed.deps == {"Sales"}


def test_parameters_are_inlined_as_literals(engine, sales_ctx):
    sales_ctx.params.update(
        {
            "Multiplier": ("integer", 3),
            "Limit": ("real", 150.0),
            "Start Date": ("date", "2023-01-01"),
            "Region Choice": ("string", "East"),
            "Enabled": ("boolean", True),
        }
    )
    cases = [
        (
            "[Sales] * [Parameters].[Multiplier]",
            300.0,
            "real",
        ),
        (
            "IF [Sales] > [Parameters].[Limit] "
            "THEN 'high' ELSE 'low' END",
            "low",
            "string",
        ),
        (
            "[Parameters].[Start Date] + 6",
            dt.date(2023, 1, 7),
            "date",
        ),
        (
            "[Region] = [Parameters].[Region Choice]",
            True,
            "boolean",
        ),
        ("[Parameters].[Multiplier] + 0.5", 3.5, "real"),
        (
            "IF [Parameters].[Enabled] THEN 1 ELSE 0 END",
            1,
            "integer",
        ),
    ]
    for formula, expected, expected_type in cases:
        actual, typed = _run(engine, sales_ctx, formula)
        _assert_value(actual, expected)
        assert typed.type == expected_type
        assert typed.deps == (
            {"Sales"} if "Multiplier]" in formula and "[Sales]" in formula
            else {"Sales"} if "[Parameters].[Limit]" in formula
            else {"Region"} if "[Parameters].[Region Choice]" in formula
            else set()
        )


AGGREGATE_CASES = [
    (
        "SUM([Sales])",
        [600.0, 310.0, 700.0, 600.0],
    ),
    (
        "SUM([Profit]) + 10",
        [90.0, 66.0, 156.0, 150.0],
    ),
    (
        "SUM([Sales]) - SUM([Profit])",
        [520.0, 254.0, 554.0, 460.0],
    ),
    (
        "SUM([Sales]) / SUM([Quantity])",
        [100.0, 310.0 / 6.0, 87.5, 60.0],
    ),
]


@pytest.mark.parametrize("formula,expected_values", AGGREGATE_CASES)
def test_aggregate_formulas_group_by_region(
    engine, sales_ctx, formula, expected_values
):
    typed = translate_formula(formula, sales_ctx)
    assert typed.is_agg
    expression = typed.sql.sql(dialect="duckdb")
    _, rows = engine.execute(
        "SELECT Region, {} AS value FROM sales "
        "GROUP BY Region ORDER BY Region".format(expression)
    )

    assert [row[0] for row in rows] == ["East", "North", "South", "West"]
    assert len(rows) == len(expected_values)
    for row, expected in zip(rows, expected_values):
        _assert_value(row[1], expected)


def test_unknown_field_and_function_errors(sales_ctx):
    with pytest.raises(FormulaError) as field_error:
        translate_formula("1 + [Missing]", sales_ctx)
    assert field_error.value.message == "Unknown field [Missing]"
    assert field_error.value.pos == 4

    with pytest.raises(FormulaError) as function_error:
        translate_formula("NO_SUCH_FUNCTION(1)", sales_ctx)
    assert function_error.value.message == "Unknown function NO_SUCH_FUNCTION"


def test_calc_cycle_is_an_error(sales_ctx):
    sales_ctx.calcs.update(
        {
            "First": "[Second]",
            "Second": "[first]",
        }
    )
    with pytest.raises(FormulaError) as error:
        translate_formula("[First]", sales_ctx)
    message = error.value.message.lower()
    assert "circular" in message or "cycle" in message


def test_aggregate_mixing_and_nesting_errors(sales_ctx):
    with pytest.raises(FormulaError) as mixing_error:
        translate_formula("SUM([Sales]) + [Profit]", sales_ctx)
    assert (
        mixing_error.value.message
        == "Cannot mix aggregate and non-aggregate arguments"
    )

    with pytest.raises(FormulaError) as nesting_error:
        translate_formula("SUM(SUM([Sales]))", sales_ctx)
    assert nesting_error.value.message == "Cannot nest aggregate functions"


def test_unknown_parameter_lod_and_arity_errors(sales_ctx):
    with pytest.raises(FormulaError) as parameter_error:
        translate_formula("[Parameters].[Missing]", sales_ctx)
    assert parameter_error.value.message == "Unknown parameter [Missing]"

    with pytest.raises(FormulaError) as lod_error:
        translate_formula("{FIXED [Region] : SUM([Sales])}", sales_ctx)
    assert lod_error.value.message == "LOD expressions need a view"

    with pytest.raises(FormulaError) as arity_error:
        translate_formula("SUM()", sales_ctx)
    assert "argument" in arity_error.value.message


def test_date_minus_date_is_days_between(sales_ctx):
    typed = translate_formula("[Order Date] - [Order Date]", sales_ctx)  # Tableau: the number of days between
    assert typed.type == "integer"


def test_date_plus_date_is_rejected(sales_ctx):
    with pytest.raises(FormulaError):
        translate_formula("[Order Date] + [Order Date]", sales_ctx)
