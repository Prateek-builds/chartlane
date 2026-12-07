# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DuckDB execution tests for table calculation functions."""
import pytest
from sqlglot import exp

from chartlane.compiler.fn_tablecalc import FUNCS
from chartlane.compiler.funcdef import TABLECALC
from tests.helpers import run_window


ALL_FUNCTIONS = (
    "RUNNING_SUM",
    "RUNNING_AVG",
    "RUNNING_MIN",
    "RUNNING_MAX",
    "RUNNING_COUNT",
    "WINDOW_SUM",
    "WINDOW_AVG",
    "WINDOW_MIN",
    "WINDOW_MAX",
    "WINDOW_COUNT",
    "WINDOW_MEDIAN",
    "WINDOW_STDEV",
    "WINDOW_STDEVP",
    "WINDOW_VAR",
    "WINDOW_VARP",
    "WINDOW_PERCENTILE",
    "WINDOW_CORR",
    "WINDOW_COVAR",
    "WINDOW_COVARP",
    "LOOKUP",
    "RANK",
    "RANK_DENSE",
    "RANK_MODIFIED",
    "RANK_UNIQUE",
    "RANK_PERCENTILE",
    "INDEX",
    "FIRST",
    "LAST",
    "SIZE",
    "TOTAL",
    "PREVIOUS_VALUE",
)


def _check(actual, expected):
    assert len(actual) == len(expected)
    for got, want in zip(actual, expected):
        if want is None:
            assert got is None
        else:
            assert got == pytest.approx(want)


def test_every_tablecalc_function_is_registered():
    assert set(ALL_FUNCTIONS).issubset(set(FUNCS))
    for name in ALL_FUNCTIONS:
        assert FUNCS[name].category == "Table Calculation"
        assert FUNCS[name].kind == TABLECALC


@pytest.mark.parametrize(
    "name,expected",
    [
        ("RUNNING_SUM", [1, 3, 3, 7]),
        ("RUNNING_AVG", [1, 1.5, 1.5, 7.0 / 3.0]),
        ("RUNNING_MIN", [1, 1, 1, 1]),
        ("RUNNING_MAX", [1, 2, 2, 4]),
        ("RUNNING_COUNT", [1, 2, 2, 3]),
    ],
)
def test_running_functions(name, expected):
    actual = run_window(name, [1, 2, None, 4])
    _check(actual, expected)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("RUNNING_SUM", [1, 3, None, 4]),
        ("TOTAL", [3, 3, 4, 4]),
    ],
)
def test_partitioned_running_sum_and_total(name, expected):
    actual = run_window(
        name,
        [1, 2, None, 4],
        partitions=["a", "a", "b", "b"],
    )
    _check(actual, expected)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("WINDOW_SUM", [6] * 4),
        ("WINDOW_AVG", [2] * 4),
        ("WINDOW_MIN", [1] * 4),
        ("WINDOW_MAX", [3] * 4),
        ("WINDOW_COUNT", [3] * 4),
        ("WINDOW_MEDIAN", [2] * 4),
        ("WINDOW_STDEV", [1] * 4),
        ("WINDOW_STDEVP", [(2.0 / 3.0) ** 0.5] * 4),
        ("WINDOW_VAR", [1] * 4),
        ("WINDOW_VARP", [2.0 / 3.0] * 4),
    ],
)
def test_whole_partition_window_aggregates(name, expected):
    actual = run_window(name, [3, 1, None, 2])
    _check(actual, expected)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("WINDOW_SUM", [None, None]),
        ("WINDOW_AVG", [None, None]),
        ("WINDOW_MIN", [None, None]),
        ("WINDOW_MAX", [None, None]),
        ("WINDOW_COUNT", [0, 0]),
        ("WINDOW_MEDIAN", [None, None]),
        ("WINDOW_STDEV", [None, None]),
        ("WINDOW_STDEVP", [None, None]),
        ("WINDOW_VAR", [None, None]),
        ("WINDOW_VARP", [None, None]),
    ],
)
def test_window_aggregates_with_only_null_arguments(name, expected):
    _check(run_window(name, [None, None]), expected)


@pytest.mark.parametrize(
    "name,offsets,expected",
    [
        ("WINDOW_SUM", (-2, 0), [1, 3, 6, 9, 7]),
        ("WINDOW_AVG", (-2, 0), [1, 1.5, 2, 3, 3.5]),
        ("WINDOW_MIN", (-2, 0), [1, 1, 1, 2, 3]),
        ("WINDOW_MAX", (0, 1), [2, 3, 4, 4, None]),
        ("WINDOW_COUNT", (-2, 0), [1, 2, 3, 3, 2]),
        ("WINDOW_MEDIAN", (-2, 0), [1, 1.5, 2, 3, 3.5]),
    ],
)
def test_relative_window_frames(name, offsets, expected):
    actual = run_window(name, [1, 2, 3, 4, None], *offsets)
    _check(actual, expected)


@pytest.mark.parametrize(
    "percentile,expected",
    [
        (0.0, [1] * 4),
        (0.5, [2] * 4),
        (1.0, [3] * 4),
    ],
)
def test_window_percentile(percentile, expected):
    actual = run_window("WINDOW_PERCENTILE", [3, 1, None, 2], percentile)
    _check(actual, expected)


def test_window_percentile_relative_frame():
    actual = run_window(
        "WINDOW_PERCENTILE",
        [1, 2, 3, None],
        0.5,
        -1,
        0,
    )
    _check(actual, [1, 1.5, 2.5, 3])


@pytest.mark.parametrize(
    "name,expected",
    [
        ("WINDOW_CORR", [1.0] * 4),
        ("WINDOW_COVAR", [7.0 / 3.0] * 4),
        ("WINDOW_COVARP", [14.0 / 9.0] * 4),
    ],
)
def test_window_pair_statistics(name, expected):
    # For non-NULL rows, x = i + 1. The NULL x row is excluded.
    actual = run_window(name, [1, 2, None, 4], exp.column("i"))
    _check(actual, expected)


def test_window_pair_statistics_frame_and_null_argument():
    covar = run_window(
        "WINDOW_COVAR",
        [1, 2, 3],
        exp.column("i"),
        -1,
        0,
    )
    _check(covar, [None, 0.5, 0.5])

    corr = run_window("WINDOW_CORR", [1, 2], None)
    _check(corr, [None, None])


@pytest.mark.parametrize(
    "offset,expected",
    [
        (-2, [None, None, 10, 20]),
        (-1, [None, 10, 20, None]),
        (0, [10, 20, None, 40]),
        (1, [20, None, 40, None]),
        (2, [None, 40, None, None]),
        (9, [None, None, None, None]),
    ],
)
def test_lookup(offset, expected):
    _check(run_window("LOOKUP", [10, 20, None, 40], offset), expected)


@pytest.mark.parametrize(
    "name,direction,expected",
    [
        ("RANK", None, [4, 2, 2, 1, None]),
        ("RANK_DENSE", None, [3, 2, 2, 1, None]),
        ("RANK_MODIFIED", None, [4, 3, 3, 1, None]),
        ("RANK_UNIQUE", None, [4, 2, 3, 1, None]),
        (
            "RANK_PERCENTILE",
            None,   # default order is ascending: the lowest value is 0, the highest 1
            [0, 1.0 / 3.0, 1.0 / 3.0, 1, None],
        ),
        ("RANK", "ASC", [1, 2, 2, 4, None]),
        ("RANK_DENSE", "ASC", [1, 2, 2, 3, None]),
        ("RANK_MODIFIED", "ASC", [1, 3, 3, 4, None]),
        ("RANK_UNIQUE", "ASC", [1, 2, 3, 4, None]),
        (
            "RANK_PERCENTILE",
            "ASC",
            [0, 1.0 / 3.0, 1.0 / 3.0, 1, None],
        ),
    ],
)
def test_rank_functions(name, direction, expected):
    extra = () if direction is None else (direction,)
    actual = run_window(name, [10, 20, 20, 30, None], *extra)
    _check(actual, expected)


def test_rank_percentile_single_value_and_nulls():
    _check(run_window("RANK_PERCENTILE", [7]), [0.0])
    _check(run_window("RANK_PERCENTILE", [None, 5]), [None, 0.0])
    _check(run_window("RANK", [None, None]), [None, None])


@pytest.mark.parametrize(
    "name,expected",
    [
        ("INDEX", [1, 2, 3, 4]),
        ("FIRST", [0, -1, -2, -3]),
        ("LAST", [3, 2, 1, 0]),
        ("SIZE", [4, 4, 4, 4]),
    ],
)
def test_positional_functions(name, expected):
    _check(run_window(name, [None, 10, 20, 30]), expected)


def test_previous_value_is_a_marker_for_the_recursive_planner():
    # the recurrence itself is evaluated by tc_recursive; see tests/parity (tc.previous_value.*)
    from sqlglot import exp

    from chartlane.compiler import registry
    from chartlane.compiler.funcdef import Ctx

    built = registry.get("PREVIOUS_VALUE").build([exp.Literal.number(0)], Ctx())
    assert isinstance(built, exp.Anonymous) and built.name == "__TC_PV"
