# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-fiscal: a field's own fiscalYearStart / weekStart (Default Properties > Date Properties) on the shelf and in calcs."""
import datetime as dt
import re

import pytest

from tests.conftest import SALES
from chartlane.compiler.dialects import render
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import calc, field_index, measure, pill, sheet, workbook

DATES = sorted({r[4] for r in SALES})


def as_date(value):
    if isinstance(value, dt.datetime):
        return value.date()
    return value if isinstance(value, dt.date) else dt.date.fromisoformat(str(value)[:10])


def wb(meta=None, calcs=()):
    w = workbook(calcs=[calc("Other Date", "[Order Date]")] + list(calcs))
    if meta:
        w["datasources"][0]["fields"] = {"Order Date": meta}
    return w


def shifted(day, start):
    month = day.month - (start - 1)
    year = day.year
    if month < 1:
        month, year = month + 12, year - 1
    return year, month


def fiscal_parts(day, start):
    year, month = shifted(day, start)
    return year, (month - 1) // 3 + 1


def date_pill(field, part, mode="part"):
    return {"field": field, "agg": "NONE", "discrete": True, "date": {"part": part, "mode": mode}}


def table(engine, workbook_, *pills):
    r = compile_sheet(workbook_, sheet(columns=list(pills), rows=[measure("Quantity", agg="SUM")]), engine=engine)
    return {tuple(row[i] for i in range(len(pills))) for row in r["rows"]}


@pytest.mark.parametrize("start", [4, 10])
def test_shelf_year_and_quarter_follow_the_fields_fiscal_year(engine, start):
    got = table(engine, wb({"fiscalYearStart": start}), date_pill("Order Date", "year"), date_pill("Order Date", "quarter"))
    assert got == {fiscal_parts(day, start) for day in DATES}
    assert got != {(d.year, (d.month - 1) // 3 + 1) for d in DATES}      # not the calendar parts


def test_other_fields_and_the_default_are_untouched(engine):
    # "Other Date" has no meta of its own, so it keeps the calendar year even though Order Date is fiscal
    got = table(engine, wb({"fiscalYearStart": 4}), date_pill("Other Date", "year"), date_pill("Other Date", "quarter"))
    assert got == {(d.year, (d.month - 1) // 3 + 1) for d in DATES}
    plain = table(engine, wb(), date_pill("Order Date", "year"), date_pill("Order Date", "quarter"))
    assert plain == got


def test_data_source_default_still_applies_when_the_field_has_none(engine):
    w = wb()
    w["datasources"][0]["fiscalYearStart"] = 7
    assert table(engine, w, date_pill("Order Date", "year")) == {(fiscal_parts(d, 7)[0],) for d in DATES}
    w["datasources"][0]["fields"] = {"Order Date": {"fiscalYearStart": 2}}       # the field's own value wins
    assert table(engine, w, date_pill("Order Date", "year")) == {(fiscal_parts(d, 2)[0],) for d in DATES}


def test_datetrunc_quarter_starts_at_the_fiscal_month(engine):
    got = table(engine, wb({"fiscalYearStart": 4}), date_pill("Order Date", "quarter", "trunc"))
    expected = set()
    for day in DATES:
        year, quarter = fiscal_parts(day, 4)
        first_month = (quarter - 1) * 3 + 4              # the fiscal quarter's first calendar month
        start_year = year + (1 if first_month > 12 else 0)
        expected.add((dt.date(start_year, first_month - 12 if first_month > 12 else first_month, 1),))
    assert {(as_date(v),) for (v,) in got} == expected


def test_calcs_over_the_field_use_the_field_meta(engine):
    w = wb({"fiscalYearStart": 4}, calcs=[
        calc("FY", "DATEPART('year', [Order Date])"), calc("FQ", "DATEPART('quarter', [Order Date])"),
        calc("CY", "DATEPART('year', [Other Date])"),
    ])
    r = compile_sheet(w, sheet(columns=[pill("Order ID"), pill("FY"), pill("FQ"), pill("CY")],
                               rows=[]), engine=engine)
    by_id = {row[field_index(r, "Order ID")]: row for row in r["rows"]}
    for order in SALES:
        row = by_id[order[0]]
        year, quarter = fiscal_parts(order[4], 4)
        assert (row[field_index(r, "FY")], row[field_index(r, "FQ")]) == (year, quarter)
        assert row[field_index(r, "CY")] == order[4].year


@pytest.mark.parametrize("week_start,weekday", [("monday", 0), ("Wednesday", 2), ("sat", 5), (1, 0), ("1", 0)])
def test_week_start_moves_the_week_truncation(engine, week_start, weekday):
    got = table(engine, wb({"weekStart": week_start}), date_pill("Order Date", "week", "trunc"))
    assert got and all(as_date(v).weekday() == weekday for (v,) in got)
    sunday = table(engine, wb(), date_pill("Order Date", "week", "trunc"))
    assert all(as_date(v).weekday() == 6 for (v,) in sunday)


def test_week_number_changes_with_the_week_start_in_a_calc(engine):
    w = wb({"weekStart": "monday"}, calcs=[calc("W", "DATEPART('week', [Order Date])"), calc("W0", "DATEPART('week', [Other Date])"),
                                           calc("T", "DATETRUNC('week', [Order Date])")])
    r = compile_sheet(w, sheet(columns=[pill("Order ID"), pill("W"), pill("W0"), pill("T")], rows=[]), engine=engine)
    trunc = {row[field_index(r, "Order ID")]: row[field_index(r, "T")] for row in r["rows"]}
    assert all(as_date(v).weekday() == 0 for v in trunc.values())
    assert any(row[field_index(r, "W")] != row[field_index(r, "W0")] for row in r["rows"])      # Monday weeks number differently


def test_bad_values_are_ignored(engine):
    got = table(engine, wb({"fiscalYearStart": 13, "weekStart": "someday"}), date_pill("Order Date", "year"))
    assert got == {(d.year,) for d in DATES}


@pytest.mark.parametrize("dialect", ["duckdb", "postgres", "trino", "mysql", "exasol"])
def test_every_dialect_renders_the_fiscal_shift(engine, dialect):
    sql = compile_sheet(wb({"fiscalYearStart": 4, "weekStart": "monday"}),
                        sheet(columns=[date_pill("Order Date", "year"), date_pill("Order Date", "week", "trunc")],
                              rows=[measure("Quantity", agg="SUM")]), engine=engine)["sql"]
    out = render(sql, dialect)
    assert re.search(r"INTERVAL '3'? ?MONTH", out), out[-300:]      # the year is taken from the date moved back by start - 1 months
