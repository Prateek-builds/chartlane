# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from tests.helpers import run_func
from chartlane.compiler.fn_logic import FUNCS


@pytest.mark.parametrize(
    "args, expected",
    [
        ((True, "yes", "no"), "yes"),
        ((False, "yes", "no"), "no"),
        ((None, "yes", "no"), None),
        ((None, "yes", "no", "unknown"), "unknown"),
        ((True, None, "no"), None),
        ((False, "yes", None), None),
        ((True, 1, 2, 3), 1),
        ((False, 1, 2, 3), 2),
    ],
)
def test_iif(args, expected):
    assert run_func("IIF", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        ((1, 2), 1),
        ((0, 2), 0),
        ((False, True), False),
        ((None, 2), 2),
        ((None, "fallback"), "fallback"),
        ((None, None), None),
        (("value", "fallback"), "value"),
    ],
)
def test_ifnull(args, expected):
    assert run_func("IFNULL", *args) == expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (None, True),
        (0, False),
        ("", False),
        (False, False),
        ("value", False),
    ],
)
def test_isnull(value, expected):
    assert run_func("ISNULL", value) is expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (None, 0),
        (0, 0),
        (4, 4),
        (-2, -2),
        (4.5, 4.5),
        (-2.5, -2.5),
    ],
)
def test_zn(value, expected):
    assert run_func("ZN", value) == expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (12, "12"),
        (12.5, "12.5"),
        ("abc", "abc"),
        (None, None),
    ],
)
def test_str(value, expected):
    assert run_func("STR", value) == expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (3.9, 3),
        (3.2, 3),
        (-3.9, -3),
        (-3.2, -3),
        (4, 4),
        ("12.9", 12),
        (None, None),
    ],
)
def test_int(value, expected):
    assert run_func("INT", value) == expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (3, 3.0),
        (-1.25, -1.25),
        ("2.5", 2.5),
        (None, None),
    ],
)
def test_float(value, expected):
    assert run_func("FLOAT", value) == expected


def test_every_listed_function_is_registered():
    expected = {
        "IIF",
        "IFNULL",
        "ISNULL",
        "ZN",
        "STR",
        "INT",
        "FLOAT",
    }
    assert expected.issubset(set(FUNCS))
