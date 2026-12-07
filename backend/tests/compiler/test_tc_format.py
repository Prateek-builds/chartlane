# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""final-13: quick table calcs get their own default number format hint (`columns[].format`) instead of inheriting the measure's currency."""
import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook

PCT = {"number": "percent", "decimals": 1}
INT = {"number": "number", "decimals": 0}


def col(engine, tc, fmt=None, field="Sales"):
    spec = sheet(columns=[pill("Category")], rows=[measure(field, table_calc=tc)])
    if fmt is not None:
        spec["format"] = fmt
    result = compile_sheet(workbook(), spec, engine=engine)
    return result["columns"][field_index(result, field)]


@pytest.mark.parametrize("tc", [
    {"type": "percent_of_total", "computeUsing": "table_across"},
    {"type": "percent_difference", "computeUsing": "table_across", "relativeTo": "previous"},
    {"type": "yoy_growth", "computeUsing": "table_across"},
    {"type": "compound_growth", "computeUsing": "table_across"},
])
def test_percent_family_gets_a_percent_format(engine, tc):
    assert col(engine, tc)["format"] == PCT


@pytest.mark.parametrize("tc", [
    {"type": "rank", "computeUsing": "table_across"},
    {"type": "rank", "computeUsing": "table_across", "rankType": "dense"},
    {"type": "rank", "computeUsing": "table_across", "rankType": "unique", "direction": "asc"},
    {"type": "index", "computeUsing": "table_across"},
])
def test_rank_and_index_get_a_whole_number_format(engine, tc):
    assert col(engine, tc)["format"] == INT


@pytest.mark.parametrize("tc", [
    {"type": "running_total", "computeUsing": "table_across"},
    {"type": "running_total", "computeUsing": "table_across", "agg": "AVG"},
    {"type": "moving_average", "computeUsing": "table_across", "window": {"prev": 1, "next": 0}},
    {"type": "difference", "computeUsing": "table_across"},
])
def test_running_window_and_difference_keep_the_base_format(engine, tc):
    assert "format" not in col(engine, tc)


def test_plain_columns_have_no_format_hint(engine):
    spec = sheet(columns=[pill("Category")], rows=[measure("Sales")])
    result = compile_sheet(workbook(), spec, engine=engine)
    assert all("format" not in c for c in result["columns"])


def test_an_explicit_user_format_wins_over_the_hint(engine):
    user = {"Sales": {"number": "currency", "decimals": 0}}
    assert "format" not in col(engine, {"type": "rank", "computeUsing": "table_across"}, fmt=user)
    assert "format" not in col(engine, {"type": "percent_of_total", "computeUsing": "table_across"}, fmt=user)


def test_a_format_of_another_field_does_not_suppress_the_hint(engine):
    other = {"Profit": {"number": "currency", "decimals": 0}}
    assert col(engine, {"type": "rank", "computeUsing": "table_across"}, fmt=other)["format"] == INT


def test_running_total_carries_the_base_field_format_when_there_is_one(engine):
    user = {"Sales": {"number": "currency", "decimals": 0}}
    tc = {"type": "running_total", "computeUsing": "table_across"}
    assert col(engine, tc, fmt=user)["format"] == user["Sales"]
    assert "format" not in col(engine, tc)
