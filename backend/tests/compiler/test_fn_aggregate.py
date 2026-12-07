# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import math

import pytest

from chartlane.compiler.fn_aggregate import FUNCS
from chartlane.compiler.funcdef import AGGREGATE, Ctx, sql_template
from tests.helpers import run_agg, run_func, run_sql

FUNCTION_NAMES = (
    "SUM",
    "AVG",
    "MIN",
    "MAX",
    "COUNT",
    "COUNTD",
    "MEDIAN",
    "ATTR",
    "STDEV",
    "STDEVP",
    "VAR",
    "VARP",
    "PERCENTILE",
    "CORR",
    "COVAR",
    "COVARP",
)


def _assert_result(actual, expected):
    if expected is None:
        assert actual is None
    elif isinstance(expected, float):
        assert actual == pytest.approx(expected)
    else:
        assert actual == expected


def _run_pair(name, values):
    args = [sql_template("x"), sql_template("y")]
    aggregate = FUNCS[name].build(args, Ctx()).sql(dialect="duckdb")
    return run_sql(
        aggregate + " FROM (VALUES " + values + ") AS t(x, y)"
    )


def test_every_listed_function_is_registered():
    assert set(FUNCTION_NAMES).issubset(FUNCS)
    for name in FUNCTION_NAMES:
        definition = FUNCS[name]
        assert definition.category == "Aggregate"
        assert definition.kind == AGGREGATE
        assert definition.syntax
        assert definition.description


@pytest.mark.parametrize(
    "name,values,expected",
    [
        ("SUM", [1, 2, None, 3], 6.0),
        ("SUM", [None, None], None),
        ("SUM", [], None),
        ("AVG", [1, 2, None, 3], 2.0),
        ("AVG", [None], None),
        ("MIN", [3, None, 1, 2], 1.0),
        ("MIN", [None, None], None),
        ("MAX", [3, None, 1, 2], 3.0),
        ("MAX", [], None),
        ("COUNT", [1, None, 2, None], 2),
        ("COUNT", [None, None], 0),
        ("COUNT", [], 0),
        ("COUNTD", [1, 1, None, 2, 2, 3], 3),
        ("COUNTD", [None, None], 0),
        ("MEDIAN", [1, None, 2, 4, 3], 2.5),
        ("MEDIAN", [1, 2, None, 3], 2.0),
        ("MEDIAN", [None], None),
        ("ATTR", [5, None, 5], 5.0),
        ("ATTR", [5, 6, None], None),
        ("ATTR", [None, None], None),
        ("STDEV", [1, 2, 3, None], 1.0),
        ("STDEV", [1, None], None),
        ("STDEVP", [1, 2, 3, None], math.sqrt(2.0 / 3.0)),
        ("STDEVP", [1, None], 0.0),
        ("STDEVP", [None], None),
        ("VAR", [1, 2, 3, None], 1.0),
        ("VAR", [1, None], None),
        ("VARP", [1, 2, 3, None], 2.0 / 3.0),
        ("VARP", [1, None], 0.0),
        ("VARP", [None], None),
    ],
)
def test_unary_aggregates(name, values, expected):
    _assert_result(run_agg(name, values), expected)


@pytest.mark.parametrize(
    "name,args,expected",
    [
        ("MIN", (9, 4), 4),
        ("MAX", (9, 4), 9),
        ("MIN", (-2, 3), -2),
        ("MAX", (-2, 3), 3),
        ("MIN", (None, 4), 4),
        ("MAX", (None, 4), 4),
        ("MIN", (None, None), None),
        ("MAX", (None, None), None),
    ],
)
def test_min_max_scalar_form(name, args, expected):
    assert FUNCS[name].min_args == 1
    assert FUNCS[name].max_args == 2
    _assert_result(run_func(name, *args), expected)


@pytest.mark.parametrize(
    "values,percentile,expected",
    [
        ([1, 2, None, 3, 4], 0.0, 1.0),
        ([1, 2, None, 3, 4], 0.25, 1.75),
        ([1, 2, None, 3, 4], 0.5, 2.5),
        ([1, 2, None, 3, 4], 0.75, 3.25),
        ([1, 2, None, 3, 4], 1.0, 4.0),
        ([7, None], 0.5, 7.0),
        ([None, None], 0.5, None),
        ([], 0.5, None),
    ],
)
def test_percentile(values, percentile, expected):
    _assert_result(run_agg("PERCENTILE", values, percentile), expected)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("CORR", 1.0),
        ("COVAR", 2.0),
        ("COVARP", 4.0 / 3.0),
    ],
)
def test_two_argument_aggregates(name, expected):
    values = (
        "(1.0, 2.0), (2.0, 4.0), (3.0, 6.0), "
        "(4.0, NULL), (NULL, 8.0), (NULL, NULL)"
    )
    _assert_result(_run_pair(name, values), expected)


@pytest.mark.parametrize("name", ["CORR", "COVAR", "COVARP"])
def test_two_argument_aggregates_with_no_complete_pairs(name):
    values = "(1.0, NULL), (NULL, 2.0), (NULL, NULL)"
    assert _run_pair(name, values) is None


@pytest.mark.parametrize(
    "name,expected",
    [
        ("CORR", None),
        ("COVAR", None),
        ("COVARP", 0.0),
    ],
)
def test_two_argument_aggregates_with_one_complete_pair(name, expected):
    values = "(1.0, NULL), (2.0, 4.0), (NULL, 8.0)"
    _assert_result(_run_pair(name, values), expected)
