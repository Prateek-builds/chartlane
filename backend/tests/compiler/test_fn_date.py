# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for date and time calculation functions against real DuckDB results."""
import datetime as dt

import pytest

from chartlane.compiler.registry import FUNCTIONS as FUNCS
from tests.helpers import run_func, run_sql


STAMP = dt.datetime(2024, 5, 15, 13, 45, 56)

EXPECTED_FUNCTIONS = (
    "DATETRUNC",
    "DATEDIFF",
    "DATEADD",
    "DATEPART",
    "DATENAME",
    "TODAY",
    "NOW",
    "YEAR",
    "QUARTER",
    "MONTH",
    "DAY",
    "WEEK",
    "HOUR",
    "MINUTE",
    "SECOND",
    "ISDATE",
    "DATE",
    "DATETIME",
    "MAKEDATE",
    "MAKEDATETIME",
    "MAKETIME",
    "ISOYEAR",
    "ISOWEEK",
    "ISOQUARTER",
    "ISOWEEKDAY",
)


def test_every_listed_function_is_registered():
    missing = [name for name in EXPECTED_FUNCTIONS if name not in FUNCS]
    assert not missing
    for name in EXPECTED_FUNCTIONS:
        assert FUNCS[name].category == "Date"
        assert FUNCS[name].syntax
        assert FUNCS[name].description


@pytest.mark.parametrize(
    "args,expected",
    [
        (("year", STAMP), dt.datetime(2024, 1, 1)),
        (("qq", dt.date(2024, 5, 15)), dt.date(2024, 4, 1)),
        (
            ("month", "2024-05-15 13:45:56"),
            dt.datetime(2024, 5, 1),
        ),
        (("week", dt.date(2024, 5, 15)), dt.date(2024, 5, 12)),
        (
            ("week", dt.date(2024, 5, 15), "MONDAY"),
            dt.date(2024, 5, 13),
        ),
        (("day", dt.date(2024, 5, 15)), dt.date(2024, 5, 15)),
        (("hour", STAMP), dt.datetime(2024, 5, 15, 13)),
        (("minute", STAMP), dt.datetime(2024, 5, 15, 13, 45)),
        (("second", STAMP), STAMP),
        (("dayofyear", dt.date(2024, 5, 15)), dt.date(2024, 5, 15)),
        (("weekday", dt.date(2024, 5, 15)), dt.date(2024, 5, 15)),
        (("month", None), None),
        ((None, dt.date(2024, 5, 15)), None),
        (("week", dt.date(2024, 5, 15), None), None),
    ],
)
def test_datetrunc(args, expected):
    assert run_func("DATETRUNC", *args) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        (("year", dt.date(2023, 12, 31), dt.date(2024, 1, 1)), 1),
        (("quarter", dt.date(2024, 3, 31), dt.date(2024, 4, 1)), 1),
        (("month", dt.date(2024, 1, 31), dt.date(2024, 2, 1)), 1),
        (("week", dt.date(2024, 5, 11), dt.date(2024, 5, 12)), 1),
        (
            ("week", dt.date(2024, 5, 11), dt.date(2024, 5, 12), "monday"),
            0,
        ),
        (
            (
                "day",
                dt.datetime(2024, 5, 1, 23, 59, 59),
                dt.datetime(2024, 5, 2),
            ),
            1,
        ),
        (
            (
                "hour",
                dt.datetime(2024, 5, 15, 13, 59),
                dt.datetime(2024, 5, 15, 14),
            ),
            1,
        ),
        (
            (
                "minute",
                dt.datetime(2024, 5, 15, 13, 45, 59),
                dt.datetime(2024, 5, 15, 13, 46),
            ),
            1,
        ),
        (
            (
                "second",
                dt.datetime(2024, 5, 15, 13, 45, 56),
                dt.datetime(2024, 5, 15, 13, 45, 57),
            ),
            1,
        ),
        (("dayofyear", dt.date(2024, 5, 15), dt.date(2024, 5, 16)), 1),
        (("weekday", dt.date(2024, 5, 15), dt.date(2024, 5, 16)), 1),
        (("day", dt.date(2024, 5, 15), dt.date(2024, 5, 15)), 0),
        (("month", None, dt.date(2024, 5, 15)), None),
        (("month", dt.date(2024, 5, 15), None), None),
    ],
)
def test_datediff(args, expected):
    assert run_func("DATEDIFF", *args) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        (("yy", 1, dt.date(2024, 1, 15)), dt.date(2025, 1, 15)),
        (("qq", 1, dt.date(2024, 1, 15)), dt.date(2024, 4, 15)),
        (("m", 1, dt.date(2024, 1, 15)), dt.date(2024, 2, 15)),
        (("w", 1, dt.date(2024, 1, 15)), dt.date(2024, 1, 16)),   # Tableau: w = weekday (adds a day); week is wk/ww
        (("ww", 1, dt.date(2024, 1, 15)), dt.date(2024, 1, 22)),
        (("d", -1, dt.date(2024, 1, 15)), dt.date(2024, 1, 14)),
        (("hh", 2, STAMP), dt.datetime(2024, 5, 15, 15, 45, 56)),
        (("n", 30, STAMP), dt.datetime(2024, 5, 15, 14, 15, 56)),
        (("s", 5, STAMP), dt.datetime(2024, 5, 15, 13, 46, 1)),
        (("dayofyear", 1, dt.date(2024, 5, 15)), dt.date(2024, 5, 16)),
        (("weekday", 1, dt.date(2024, 5, 15)), dt.date(2024, 5, 16)),
        (("day", None, dt.date(2024, 5, 15)), None),
        (("day", 1, None), None),
        ((None, 1, dt.date(2024, 5, 15)), None),
    ],
)
def test_dateadd(args, expected):
    assert run_func("DATEADD", *args) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        (("year", STAMP), 2024),
        (("quarter", STAMP), 2),
        (("month", STAMP), 5),
        (("week", dt.date(2024, 1, 7)), 2),
        (("week", dt.date(2024, 1, 7), "monday"), 1),
        (("day", STAMP), 15),
        (("hour", STAMP), 13),
        (("minute", STAMP), 45),
        (("second", STAMP), 56),
        (("dayofyear", dt.date(2024, 1, 2)), 2),
        (("weekday", STAMP), 4),
        (("weekday", STAMP, "monday"), 3),
        (("weekday", STAMP, "thursday"), 7),
        (("month", None), None),
        ((None, STAMP), None),
        (("week", STAMP, None), None),
        (("weekday", STAMP, None), None),
    ],
)
def test_datepart(args, expected):
    assert run_func("DATEPART", *args) == expected


@pytest.mark.parametrize(
    "unit,value,expected",
    [
        ("yy", STAMP, 2024),
        ("qq", STAMP, 2),
        ("m", STAMP, 5),
        ("w", dt.date(2024, 1, 7), 1),   # weekday: Sunday = 1
        ("ww", dt.date(2024, 1, 7), 2),
        ("d", STAMP, 15),
        ("hh", STAMP, 13),
        ("n", STAMP, 45),
        ("s", STAMP, 56),
    ],
)
def test_datepart_unit_abbreviations(unit, value, expected):
    assert run_func("DATEPART", unit, value) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        (("month", STAMP), "May"),
        (("m", dt.date(2024, 1, 15)), "January"),
        (("weekday", STAMP), "Wednesday"),
        (("year", STAMP), "2024"),
        (("quarter", STAMP), "2"),
        (("week", dt.date(2024, 1, 7)), "2"),
        (("day", STAMP), "15"),
        (("dayofyear", dt.date(2024, 1, 2)), "2"),
        (("hour", STAMP), "13"),
        (("month", None), None),
        (("weekday", None), None),
        ((None, STAMP), None),
    ],
)
def test_datename(args, expected):
    assert run_func("DATENAME", *args) == expected


def test_today_has_date_type_and_equals_current_date():
    value = run_func("TODAY")
    current_date = run_sql("CURRENT_DATE")
    assert isinstance(value, dt.date)
    assert not isinstance(value, dt.datetime)
    assert value == current_date


def test_now_has_datetime_type_and_is_plausible():
    value = run_func("NOW")
    current_date = run_sql("CURRENT_DATE")
    current_timestamp = run_sql("CAST(CURRENT_TIMESTAMP AS TIMESTAMP)")
    assert isinstance(value, dt.datetime)
    assert value.date() == current_date
    assert abs((value - current_timestamp).total_seconds()) < 60


@pytest.mark.parametrize(
    "name,value,expected",
    [
        ("YEAR", STAMP, 2024),
        ("QUARTER", STAMP, 2),
        ("MONTH", STAMP, 5),
        ("DAY", STAMP, 15),
        ("WEEK", dt.date(2024, 1, 7), 2),
        ("HOUR", STAMP, 13),
        ("MINUTE", STAMP, 45),
        ("SECOND", STAMP, 56),
    ],
)
def test_date_part_shortcuts(name, value, expected):
    assert run_func(name, value) == expected


@pytest.mark.parametrize(
    "name",
    ["YEAR", "QUARTER", "MONTH", "DAY", "WEEK", "HOUR", "MINUTE", "SECOND"],
)
def test_date_part_shortcuts_propagate_null(name):
    assert run_func(name, None) is None


@pytest.mark.parametrize(
    "value,expected",
    [
        ("2024-02-29", True),
        ("2024-05-17", True),
        ("2023-02-29", False),
        ("not-a-date", False),
        ("", False),
        (None, None),
    ],
)
def test_isdate(value, expected):
    assert run_func("ISDATE", value) is expected


@pytest.mark.parametrize(
    "value,expected",
    [
        ("2024-05-17", dt.date(2024, 5, 17)),
        (dt.datetime(2024, 5, 17, 13, 45, 56), dt.date(2024, 5, 17)),
        (dt.date(2024, 5, 17), dt.date(2024, 5, 17)),
        (None, None),
    ],
)
def test_date_conversion(value, expected):
    assert run_func("DATE", value) == expected


@pytest.mark.parametrize(
    "value,expected",
    [
        ("2024-05-17 13:45:56", dt.datetime(2024, 5, 17, 13, 45, 56)),
        ("2024-05-17", dt.datetime(2024, 5, 17)),
        (dt.date(2024, 5, 17), dt.datetime(2024, 5, 17)),
        (STAMP, STAMP),
        (None, None),
    ],
)
def test_datetime_conversion(value, expected):
    assert run_func("DATETIME", value) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        ((2024, 2, 29), dt.date(2024, 2, 29)),
        ((2023, 5, 17), dt.date(2023, 5, 17)),
        ((None, 1, 1), None),
        ((2024, None, 1), None),
        ((2024, 1, None), None),
    ],
)
def test_makedate(args, expected):
    assert run_func("MAKEDATE", *args) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        (
            (dt.date(2024, 5, 17), "13:45:56"),
            dt.datetime(2024, 5, 17, 13, 45, 56),
        ),
        (
            ("2024-05-17", "03:04:05"),
            dt.datetime(2024, 5, 17, 3, 4, 5),
        ),
        ((None, "13:45:56"), None),
        ((dt.date(2024, 5, 17), None), None),
    ],
)
def test_makedatetime(args, expected):
    assert run_func("MAKEDATETIME", *args) == expected


@pytest.mark.parametrize(
    "args,expected",
    [
        ((13, 45, 56), dt.time(13, 45, 56)),
        ((0, 0, 0), dt.time(0, 0, 0)),
        ((None, 0, 0), None),
        ((13, None, 0), None),
        ((13, 45, None), None),
    ],
)
def test_maketime(args, expected):
    assert run_func("MAKETIME", *args) == expected


@pytest.mark.parametrize(
    "name,expected",
    [
        ("ISOYEAR", 2020),
        ("ISOWEEK", 53),
        ("ISOQUARTER", 1),
        ("ISOWEEKDAY", 5),
    ],
)
def test_iso_date_parts(name, expected):
    # 2021-01-01 was a Friday in ISO week 53 of ISO year 2020.
    assert run_func(name, dt.date(2021, 1, 1)) == expected


@pytest.mark.parametrize(
    "name", ["ISOYEAR", "ISOWEEK", "ISOQUARTER", "ISOWEEKDAY"]
)
def test_iso_date_parts_propagate_null(name):
    assert run_func(name, None) is None
