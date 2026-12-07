# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.compiler.fn_string import FUNCS
from tests.helpers import run_func


EXPECTED_FUNCTIONS = {
    "LEFT",
    "RIGHT",
    "MID",
    "LEN",
    "UPPER",
    "LOWER",
    "TRIM",
    "LTRIM",
    "RTRIM",
    "REPLACE",
    "CONTAINS",
    "STARTSWITH",
    "ENDSWITH",
    "FIND",
    "FINDNTH",
    "SPLIT",
    "PROPER",
    "SPACE",
    "ASCII",
    "CHAR",
    "REVERSE",
}


def test_all_string_functions_are_registered():
    assert set(FUNCS) == EXPECTED_FUNCTIONS
    assert all(definition.category == "String" for definition in FUNCS.values())


@pytest.mark.parametrize(
    "args, expected",
    [
        (("abcdef", 3), "abc"),
        (("abcdef", 20), "abcdef"),
        (("abcdef", 0), ""),
        ((None, 2), None),
        (("abc", None), None),
    ],
)
def test_left(args, expected):
    assert run_func("LEFT", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("abcdef", 3), "def"),
        (("abcdef", 20), "abcdef"),
        (("abcdef", 0), ""),
        ((None, 2), None),
        (("abc", None), None),
    ],
)
def test_right(args, expected):
    assert run_func("RIGHT", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("abcdef", 2), "bcdef"),
        (("abcdef", 2, 3), "bcd"),
        (("abcdef", 10), ""),
        (("abcdef", 2, 0), ""),
        ((None, 1), None),
        (("abc", None), None),
        (("abc", 1, None), None),
    ],
)
def test_mid(args, expected):
    assert run_func("MID", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("hello",), 5),
        (("",), 0),
        (("two words",), 9),
        ((None,), None),
    ],
)
def test_len(args, expected):
    assert run_func("LEN", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("MiXeD case",), "MIXED CASE"),
        (("",), ""),
        ((None,), None),
    ],
)
def test_upper(args, expected):
    assert run_func("UPPER", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("MiXeD case",), "mixed case"),
        (("",), ""),
        ((None,), None),
    ],
)
def test_lower(args, expected):
    assert run_func("LOWER", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("  padded  ",), "padded"),
        (("\tpadded\t",), "\tpadded\t"),
        ((" \tpadded\t ",), "\tpadded\t"),
        ((None,), None),
    ],
)
def test_trim(args, expected):
    assert run_func("TRIM", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("  padded  ",), "padded  "),
        (("\tpadded",), "\tpadded"),
        ((None,), None),
    ],
)
def test_ltrim(args, expected):
    assert run_func("LTRIM", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("  padded  ",), "  padded"),
        (("padded\t",), "padded\t"),
        ((None,), None),
    ],
)
def test_rtrim(args, expected):
    assert run_func("RTRIM", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("a-b-c", "-", "+"), "a+b+c"),
        (("abcabc", "ab", "X"), "XcXc"),
        (("abc", "z", "X"), "abc"),
        ((None, "a", "x"), None),
        (("abc", None, "x"), None),
        (("abc", "b", None), None),
    ],
)
def test_replace(args, expected):
    assert run_func("REPLACE", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("Calculation", "alcu"), True),
        (("Calculation", "xyz"), False),
        (("Case", "case"), False),
        ((None, "a"), None),
        (("abc", None), None),
    ],
)
def test_contains(args, expected):
    assert run_func("CONTAINS", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("hello", "he"), True),
        (("hello", "lo"), False),
        (("hello", ""), True),
        ((None, "he"), None),
        (("hello", None), None),
    ],
)
def test_startswith(args, expected):
    assert run_func("STARTSWITH", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("hello", "lo"), True),
        (("hello", "he"), False),
        (("hello", ""), True),
        ((None, "lo"), None),
        (("hello", None), None),
    ],
)
def test_endswith(args, expected):
    assert run_func("ENDSWITH", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("Calculation", "alcu"), 2),
        (("abc", "z"), 0),
        (("a-b-c", "-", 3), 4),
        (("abc", "a", 4), 0),
        ((None, "a"), None),
        (("abc", None), None),
        (("abc", "a", None), None),
    ],
)
def test_find(args, expected):
    assert run_func("FIND", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("a,b,c,d", ",", 1), 2),
        (("a,b,c,d", ",", 2), 4),
        (("a,b,c,d", ",", 4), 0),
        (("abXXcdXXef", "XX", 2), 7),
        (("a,b,c", ",", 0), 0),
        ((None, ",", 1), None),
        (("a,b,c", None, 1), None),
        (("a,b,c", ",", None), None),
    ],
)
def test_findnth(args, expected):
    assert run_func("FINDNTH", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("a,b,c", ",", 1), "a"),
        (("a,b,c", ",", 2), "b"),
        (("a,b,c", ",", -1), "c"),
        (("a,b,c", ",", -2), "b"),
        (("a,b,c", ",", 4), ""),
        (("a,b,c", ",", -4), ""),
        (("a,b,c", ",", 0), ""),
        ((None, ",", 1), None),
        (("a,b,c", None, 1), None),
        (("a,b,c", ",", None), None),
    ],
)
def test_split(args, expected):
    assert run_func("SPLIT", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("hELLO wORLD",), "Hello World"),
        (("product name",), "Product Name"),
        (("",), ""),
        ((None,), None),
    ],
)
def test_proper(args, expected):
    assert run_func("PROPER", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        ((4,), "    "),
        ((0,), ""),
        ((-2,), ""),
        ((None,), None),
    ],
)
def test_space(args, expected):
    assert run_func("SPACE", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("A",), 65),
        (("ABC",), 65),
        (("a",), 97),
        ((None,), None),
    ],
)
def test_ascii(args, expected):
    assert run_func("ASCII", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        ((65,), "A"),
        ((97,), "a"),
        ((None,), None),
    ],
)
def test_char(args, expected):
    assert run_func("CHAR", *args) == expected


@pytest.mark.parametrize(
    "args, expected",
    [
        (("abc",), "cba"),
        (("ab cd",), "dc ba"),
        (("",), ""),
        ((None,), None),
    ],
)
def test_reverse(args, expected):
    assert run_func("REVERSE", *args) == expected
