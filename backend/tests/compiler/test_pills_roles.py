# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pill roles that Tableau users rely on: a discrete number is a dimension; formula table calcs take computeUsing."""
from dataclasses import replace

import pytest

from chartlane.compiler.errors import FormulaError
from chartlane.compiler.pills import build_pill


def test_discrete_integer_pill_is_a_dimension(sales_ctx):
    info = build_pill({"field": "Quantity", "agg": "NONE", "discrete": True}, "rows", sales_ctx)
    assert info.kind == "dim"
    assert info.role == "dimension"
    assert info.agg == "NONE"


def test_continuous_integer_pill_still_sums(sales_ctx):
    info = build_pill({"field": "Quantity", "agg": "NONE", "discrete": False}, "rows", sales_ctx)
    assert info.kind == "measure"
    assert info.agg == "SUM"


def test_discrete_real_pill_is_a_dimension(sales_ctx):
    info = build_pill({"field": "Sales", "agg": "NONE", "discrete": True}, "rows", sales_ctx)
    assert info.kind == "dim"


def test_explicit_aggregate_on_discrete_number_still_aggregates(sales_ctx):
    info = build_pill({"field": "Quantity", "agg": "AVG", "discrete": True}, "rows", sales_ctx)
    assert info.kind == "measure"
    assert info.agg == "AVG"


@pytest.mark.parametrize("compute", [
    {"computeUsing": "table_down"},
    {"computeUsing": "fields", "fields": ["Region"]},
])
def test_formula_table_calc_accepts_addressing(sales_ctx, compute):
    ctx = replace(sales_ctx, calcs={"Running": "RUNNING_SUM(SUM([Sales]))"})
    info = build_pill({"field": "Running", "agg": "NONE", "discrete": False, "tableCalc": compute}, "rows", ctx)
    assert info.kind == "tablecalc"
    assert info.pill["tableCalc"] == compute


def test_quick_table_calc_on_formula_table_calc_is_still_an_error(sales_ctx):
    ctx = replace(sales_ctx, calcs={"Running": "RUNNING_SUM(SUM([Sales]))"})
    pill = {"field": "Running", "agg": "NONE", "discrete": False,
            "tableCalc": {"type": "running_total", "computeUsing": "table_down"}}
    with pytest.raises(FormulaError):
        build_pill(pill, "rows", ctx)
