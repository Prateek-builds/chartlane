# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.funcdef import Ctx
from chartlane.compiler.parser import parse
from chartlane.compiler.tablecalc import quick_formula
from chartlane.compiler.translate import validate


INNER = "SUM([Sales])"


def _check_formula(tc, expected):
    formula = quick_formula(tc, INNER)
    assert formula == expected

    parse(formula)
    result = validate(formula, Ctx(fields={"Sales": "real"}))
    assert result["ok"], result["error"]


def test_running_total():
    _check_formula(
        {"type": "running_total"},
        "RUNNING_SUM(SUM([Sales]))",
    )
    _check_formula(
        {"type": "running_total", "agg": "AVG"},
        "RUNNING_AVG(SUM([Sales]))",
    )


def test_difference():
    _check_formula(
        {"type": "difference"},
        "SUM([Sales]) - LOOKUP(SUM([Sales]), -1)",
    )


def test_percent_difference():
    _check_formula(
        {"type": "percent_difference", "relativeTo": "previous"},
        "(SUM([Sales]) - LOOKUP(SUM([Sales]), -1)) / "
        "ABS(LOOKUP(SUM([Sales]), -1))",
    )


def test_percent_of_total():
    _check_formula(
        {"type": "percent_of_total"},
        "SUM([Sales]) / TOTAL(SUM([Sales]))",
    )


def test_rank_types_and_directions():
    _check_formula(
        {"type": "rank"},
        "RANK(SUM([Sales]), 'desc')",
    )
    _check_formula(
        {"type": "rank", "rankType": "competition", "direction": "asc"},
        "RANK(SUM([Sales]), 'asc')",
    )
    _check_formula(
        {"type": "rank", "rankType": "dense", "direction": "asc"},
        "RANK_DENSE(SUM([Sales]), 'asc')",
    )
    _check_formula(
        {"type": "rank", "rankType": "unique"},
        "RANK_UNIQUE(SUM([Sales]), 'desc')",
    )


def test_percentile():
    _check_formula(
        {"type": "percentile"},
        "RANK_PERCENTILE(SUM([Sales]))",
    )


def test_moving_average():
    _check_formula(
        {"type": "moving_average"},
        "WINDOW_AVG(SUM([Sales]), -2, 0)",
    )
    _check_formula(
        {"type": "moving_average", "window": {"prev": 3, "next": 1}},
        "WINDOW_AVG(SUM([Sales]), -3, 1)",
    )


def test_index():
    _check_formula({"type": "index"}, "INDEX()")


def test_unknown_type_raises_value_error():
    try:
        quick_formula({"type": "not_a_table_calc"}, INNER)
    except ValueError:
        pass
    else:
        raise AssertionError("unknown table calc types must raise ValueError")


def test_relative_to_first_and_last():
    assert quick_formula({"type": "difference", "relativeTo": "first"}, INNER) == "{0} - LOOKUP({0}, FIRST())".format(INNER)
    assert quick_formula({"type": "difference", "relativeTo": "last"}, INNER) == "{0} - LOOKUP({0}, LAST())".format(INNER)
    pct = quick_formula({"type": "percent_difference", "relativeTo": "first"}, INNER)
    assert "LOOKUP({}, FIRST())".format(INNER) in pct and "ABS" in pct


def test_unknown_relative_to_raises_value_error():
    import pytest

    with pytest.raises(ValueError):
        quick_formula({"type": "difference", "relativeTo": "sideways"}, INNER)


def test_growth_types():
    assert "INDEX() - 1" in quick_formula({"type": "compound_growth"}, INNER)
    assert quick_formula({"type": "yoy_growth"}, INNER) == quick_formula({"type": "percent_difference"}, INNER)
