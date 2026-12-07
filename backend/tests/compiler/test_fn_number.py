# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import math

import pytest

from tests.helpers import run_func
from chartlane.compiler.fn_number import FUNCS


FUNCTION_NAMES = [
    "ABS",
    "CEILING",
    "FLOOR",
    "ROUND",
    "SQRT",
    "SQUARE",
    "POWER",
    "EXP",
    "LN",
    "LOG",
    "SIGN",
    "SIN",
    "COS",
    "TAN",
    "ASIN",
    "ACOS",
    "ATAN",
    "ATAN2",
    "COT",
    "DEGREES",
    "RADIANS",
    "PI",
    "DIV",
]


def test_every_number_function_is_registered():
    assert set(FUNCTION_NAMES).issubset(set(FUNCS))
    for name in FUNCTION_NAMES:
        assert FUNCS[name].category == "Number"
        assert FUNCS[name].syntax
        assert FUNCS[name].description


def _assert_result(actual, expected):
    if expected is None:
        assert actual is None
    elif isinstance(expected, float):
        assert float(actual) == pytest.approx(expected, rel=1e-12, abs=1e-12)
    else:
        assert actual == expected


@pytest.mark.parametrize(
    "name,args,expected",
    [
        ("ABS", (-7.5,), 7.5),
        ("CEILING", (2.01,), 3),
        ("CEILING", (-2.01,), -2),
        ("FLOOR", (2.99,), 2),
        ("FLOOR", (-2.01,), -3),
        ("ROUND", (2.5,), 3),
        ("ROUND", (-2.5,), -3),
        ("ROUND", (12.3456, 2), 12.35),
        ("SQRT", (9,), 3.0),
        ("SQUARE", (-4,), 16),
        ("POWER", (2, 3), 8.0),
        ("POWER", (-2, 3), -8.0),
        ("EXP", (1,), math.e),
        ("LN", (math.e,), 1.0),
        ("LOG", (1000,), 3.0),
        ("LOG", (8, 2), 3.0),
        ("SIGN", (-12.5,), -1),
        ("SIGN", (0,), 0),
        ("SIGN", (12.5,), 1),
        ("SIN", (0,), 0.0),
        ("COS", (0,), 1.0),
        ("TAN", (0,), 0.0),
        ("ASIN", (1,), math.pi / 2),
        ("ACOS", (1,), 0.0),
        ("ATAN", (1,), math.pi / 4),
        ("ATAN2", (1, 1), math.pi / 4),
        ("COT", (math.pi / 4,), 1.0),
        ("DEGREES", (math.pi,), 180.0),
        ("RADIANS", (180,), math.pi),
        ("PI", (), math.pi),
        ("DIV", (17, 5), 3),
        ("DIV", (-17, 5), -3),
    ],
)
def test_number_function_results(name, args, expected):
    _assert_result(run_func(name, *args), expected)


@pytest.mark.parametrize(
    "name,args",
    [
        ("ABS", (None,)),
        ("CEILING", (None,)),
        ("FLOOR", (None,)),
        ("ROUND", (None,)),
        ("ROUND", (1.25, None)),
        ("SQRT", (None,)),
        ("SQUARE", (None,)),
        ("POWER", (None, 2)),
        ("POWER", (2, None)),
        ("EXP", (None,)),
        ("LN", (None,)),
        ("LOG", (None,)),
        ("LOG", (100, None)),
        ("SIGN", (None,)),
        ("SIN", (None,)),
        ("COS", (None,)),
        ("TAN", (None,)),
        ("ASIN", (None,)),
        ("ACOS", (None,)),
        ("ATAN", (None,)),
        ("ATAN2", (None, 1)),
        ("ATAN2", (1, None)),
        ("COT", (None,)),
        ("DEGREES", (None,)),
        ("RADIANS", (None,)),
        ("DIV", (None, 2)),
        ("DIV", (2, None)),
    ],
)
def test_null_arguments_return_null(name, args):
    assert run_func(name, *args) is None


@pytest.mark.parametrize(
    "name,args",
    [
        ("SQRT", (-1,)),
        ("LN", (0,)),
        ("LN", (-2,)),
        ("LOG", (0,)),
        ("LOG", (-2,)),
        ("LOG", (10, 0)),
        ("LOG", (10, -2)),
        ("LOG", (10, 1)),
        ("ASIN", (1.0001,)),
        ("ASIN", (-1.0001,)),
        ("ACOS", (1.0001,)),
        ("ACOS", (-1.0001,)),
        ("POWER", (-1, 0.5)),
        ("POWER", (0, -1)),
        ("COT", (0,)),
        ("DIV", (1, 0)),
    ],
)
def test_domain_errors_and_zero_division_return_null(name, args):
    assert run_func(name, *args) is None
