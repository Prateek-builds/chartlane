# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
from sqlglot import exp

from chartlane.compiler.errors import FormulaError
from chartlane.compiler.funcdef import Ctx, WindowSpec
from chartlane.compiler.translate import translate_formula, validate


def _recording_ctx(sales_ctx, window):
    calls = []

    def agg_hook(typed):
        calls.append(typed)
        return exp.column("__agg{}".format(len(calls) - 1))

    ctx = Ctx(
        fields=dict(sales_ctx.fields),
        agg_hook=agg_hook,
        window=window,
    )
    return ctx, calls


def test_running_sum_result_mode_sql_and_execution(engine, sales_ctx):
    ctx, calls = _recording_ctx(
        sales_ctx,
        WindowSpec(order_by=[(exp.column("Region"), False)]),
    )
    typed = translate_formula("RUNNING_SUM(SUM([Sales]))", ctx)
    sql = typed.sql.sql(dialect="duckdb")

    assert typed.type == "real"
    assert typed.is_agg
    assert typed.has_tablecalc
    assert typed.deps == {"Sales"}
    assert len(calls) == 1
    assert calls[0].is_agg
    inner_sql = calls[0].sql.sql(dialect="duckdb")
    assert "SUM" in inner_sql.upper()
    assert "Sales" in inner_sql
    assert "__agg0" in sql
    assert "OVER" in sql.upper()

    _, rows = engine.execute(
        "SELECT Region, {} AS value FROM ("
        "SELECT Region, SUM(Sales) AS __agg0 "
        "FROM sales GROUP BY Region"
        ") AS tc_running ORDER BY Region".format(sql)
    )
    assert [row[0] for row in rows] == ["East", "North", "South", "West"]
    for row, expected in zip(rows, [600.0, 910.0, 1610.0, 2210.0]):
        assert row[1] == pytest.approx(expected)


def test_total_ratio_result_mode_sql_and_execution(engine, sales_ctx):
    ctx, calls = _recording_ctx(sales_ctx, WindowSpec())
    typed = translate_formula(
        "SUM([Sales]) / TOTAL(SUM([Sales]))", ctx
    )
    sql = typed.sql.sql(dialect="duckdb")

    assert typed.type == "real"
    assert typed.is_agg
    assert typed.has_tablecalc
    assert typed.deps == {"Sales"}
    assert len(calls) == 2
    for call in calls:
        assert call.is_agg
        assert "SUM" in call.sql.sql(dialect="duckdb").upper()
    assert "__agg0" in sql
    assert "__agg1" in sql
    assert "/" in sql
    assert "OVER" in sql.upper()

    _, rows = engine.execute(
        "SELECT Region, {} AS value FROM ("
        "SELECT Region, SUM(Sales) AS __agg0, "
        "SUM(Sales) AS __agg1 FROM sales GROUP BY Region"
        ") AS tc_ratio ORDER BY Region".format(sql)
    )
    assert [row[0] for row in rows] == ["East", "North", "South", "West"]
    expected = [
        600.0 / 2210.0,
        310.0 / 2210.0,
        700.0 / 2210.0,
        600.0 / 2210.0,
    ]
    for row, value in zip(rows, expected):
        assert row[1] == pytest.approx(value)


def test_result_mode_skips_aggregate_mixing(sales_ctx):
    ctx, calls = _recording_ctx(sales_ctx, WindowSpec())
    typed = translate_formula("SUM([Sales]) + [Profit]", ctx)
    assert typed.is_agg
    assert not typed.has_tablecalc
    assert typed.deps == {"Sales", "Profit"}
    assert len(calls) == 1


def test_tablecalc_and_lod_view_errors(sales_ctx):
    with pytest.raises(FormulaError) as tablecalc_error:
        translate_formula("RUNNING_SUM(SUM([Sales]))", sales_ctx)
    assert (
        tablecalc_error.value.message
        == "Table calculation functions need a view"
    )
    assert tablecalc_error.value.pos == 0

    with pytest.raises(FormulaError) as lod_error:
        translate_formula("{FIXED [Region] : SUM([Sales])}", sales_ctx)
    assert lod_error.value.message == "LOD expressions need a view"
    assert lod_error.value.pos == 0


def test_lod_hook_receives_kinds_dimensions_and_inner(sales_ctx):
    calls = []

    def lod_hook(kind, dims, inner):
        calls.append((kind, dims, inner))
        return exp.column("__lod_{}".format(kind.lower()))

    ctx = Ctx(fields=dict(sales_ctx.fields), lod_hook=lod_hook)
    cases = [
        (
            "{FIXED [Region], [Category] : SUM([Sales])}",
            "FIXED",
            ["Region", "Category"],
            {"Region", "Category", "Sales"},
            False,
        ),
        (
            "{INCLUDE [Segment] : AVG([Profit])}",
            "INCLUDE",
            ["Segment"],
            {"Segment", "Profit"},
            True,
        ),
        (
            "{EXCLUDE [Category] : SUM([Sales])}",
            "EXCLUDE",
            ["Category"],
            {"Category", "Sales"},
            True,
        ),
    ]

    for index, (formula, kind, dim_names, deps, is_agg) in enumerate(cases):
        typed = translate_formula(formula, ctx)
        assert len(calls) == index + 1
        actual_kind, dims, inner = calls[index]
        assert actual_kind == kind
        assert [next(iter(dim.deps)) for dim in dims] == dim_names
        assert all(dim.type == "string" for dim in dims)
        assert inner.is_agg
        assert inner.type == "real"
        assert typed.type == inner.type
        assert typed.is_agg is is_agg
        assert not typed.has_tablecalc
        assert typed.deps == deps
        assert "__lod_{}".format(kind.lower()) in typed.sql.sql(
            dialect="duckdb"
        )


def test_lod_dimensions_and_inner_use_normal_mode(sales_ctx):
    agg_calls = []
    lod_calls = []

    def agg_hook(typed):
        agg_calls.append(typed)
        return exp.column("__agg")

    def lod_hook(kind, dims, inner):
        lod_calls.append((kind, dims, inner))
        return exp.column("__lod")

    ctx = Ctx(
        fields=dict(sales_ctx.fields),
        lod_hook=lod_hook,
        agg_hook=agg_hook,
        window=WindowSpec(),
    )
    typed = translate_formula("{FIXED [Region] : SUM([Sales])}", ctx)

    assert agg_calls == []
    assert len(lod_calls) == 1
    assert lod_calls[0][2].is_agg
    assert "SUM" in lod_calls[0][2].sql.sql(dialect="duckdb").upper()
    assert not typed.is_agg
    assert typed.deps == {"Region", "Sales"}


PARSE_ERROR = "IF [Sales] > 100 THEN 1"
VALIDATE_CASES = [
    ("[Quantity] + 1", "integer", "measure", False, None, None),
    ("[Region] + '!'", "string", "dimension", False, None, None),
    ("[Sales] > 100", "boolean", "dimension", False, None, None),
    (
        "IF [Sales] > 100 THEN 'big' ELSE 'small' END",
        "string",
        "dimension",
        False,
        None,
        None,
    ),
    (
        "CASE [Region] WHEN 'East' THEN 1 ELSE 0 END",
        "integer",
        "measure",
        False,
        None,
        None,
    ),
    ("SUM([Sales])", "real", "measure", True, None, None),
    (
        "RUNNING_SUM(SUM([Sales]))",
        "real",
        "measure",
        True,
        None,
        None,
    ),
    (
        "SUM([Sales]) / TOTAL(SUM([Sales]))",
        "real",
        "measure",
        True,
        None,
        None,
    ),
    (
        "{FIXED [Region] : SUM([Sales])}",
        "real",
        "measure",
        False,
        None,
        None,
    ),
    (
        "{INCLUDE [Category] : SUM([Sales])}",
        "real",
        "measure",
        True,
        None,
        None,
    ),
    (
        "1 + [Missing]",
        None,
        "dimension",
        False,
        "Unknown field [Missing]",
        4,
    ),
    (
        "NO_SUCH_FUNCTION(1)",
        None,
        "dimension",
        False,
        "Unknown function NO_SUCH_FUNCTION",
        0,
    ),
    ("SUM()", None, "dimension", False, "argument", 0),
    (
        "[Order Date] + [Order Date]",
        None,
        "dimension",
        False,
        "Operator +",
        0,
    ),
    (
        PARSE_ERROR,
        None,
        "dimension",
        False,
        "Expected END",
        len(PARSE_ERROR),
    ),
]


@pytest.mark.parametrize(
    "formula,expected_type,expected_role,expected_agg,error_fragment,error_pos",
    VALIDATE_CASES,
)
def test_validate_fifteen_formulas(
    sales_ctx,
    formula,
    expected_type,
    expected_role,
    expected_agg,
    error_fragment,
    error_pos,
):
    result = validate(formula, sales_ctx)
    assert set(result) == {"ok", "type", "role", "isAggregate", "error"}

    if error_fragment is None:
        assert result == {
            "ok": True,
            "type": expected_type,
            "role": expected_role,
            "isAggregate": expected_agg,
            "error": None,
        }
    else:
        assert result["ok"] is False
        assert result["type"] is None
        assert result["role"] == "dimension"
        assert result["isAggregate"] is False
        assert set(result["error"]) == {"message", "pos"}
        assert error_fragment in result["error"]["message"]
        assert result["error"]["pos"] == error_pos

    # validate() installs its dummy view hooks only on a copied context.
    assert sales_ctx.lod_hook is None
    assert sales_ctx.agg_hook is None
    assert sales_ctx.window is None
