# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.compiler.fn_regex import FUNCS
from tests.helpers import run_func


@pytest.mark.parametrize(
    ("value", "pattern", "expected"),
    [
        ("hello world", "world", True),
        ("hello world", "^world", False),
        ("hello world", "^hello", True),
        (None, "world", None),
        ("hello", None, None),
    ],
)
def test_regexp_match(value, pattern, expected):
    assert run_func("REGEXP_MATCH", value, pattern) is expected


@pytest.mark.parametrize(
    ("value", "pattern", "replacement", "expected"),
    [
        ("abc123def456", "[0-9]+", "-", "abc-def-"),
        ("hello hello", "l", "L", "heLLo heLLo"),
        ("abc", "z", "x", "abc"),
        (None, "a", "x", None),
        ("abc", None, "x", None),
        ("abc", "a", None, None),
    ],
)
def test_regexp_replace(value, pattern, replacement, expected):
    assert run_func("REGEXP_REPLACE", value, pattern, replacement) == expected


@pytest.mark.parametrize(
    ("value", "pattern", "expected"),
    [
        ("abc123def", "[0-9]+", "123"),
        ("abc123def", "([a-z]+)([0-9]+)", "abc"),
        ("a(b", r"\(", "("),
        ("abc", "[0-9]+", None),
        (None, "[a-z]+", None),
        ("abc", None, None),
    ],
)
def test_regexp_extract(value, pattern, expected):
    assert run_func("REGEXP_EXTRACT", value, pattern) == expected


@pytest.mark.parametrize(
    ("value", "pattern", "index", "expected"),
    [
        ("abc123def", "([a-z]+)([0-9]+)", 1, "abc"),
        ("abc123def", "([a-z]+)([0-9]+)", 2, "123"),
        ("abc", "([0-9]+)", 1, None),
        (None, "([a-z]+)", 1, None),
        ("abc", None, 1, None),
        ("abc", "(a)", None, None),
    ],
)
def test_regexp_extract_nth(value, pattern, index, expected):
    assert run_func("REGEXP_EXTRACT_NTH", value, pattern, index) == expected


def test_all_regex_functions_are_registered():
    assert {
        "REGEXP_MATCH",
        "REGEXP_REPLACE",
        "REGEXP_EXTRACT",
        "REGEXP_EXTRACT_NTH",
    } <= set(FUNCS)
