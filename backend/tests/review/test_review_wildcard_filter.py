# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test: Tableau's "Wildcard" filter tab: contains / starts with / ends with / exactly matches,
with Exclude. New filter kind "wildcard":
  {"field": Pill, "kind": "wildcard", "wildcard": {"match": "contains|starts_with|ends_with|exactly", "value": "st"},
   "exclude": false, "context": false, "show": false}
A NULL member never matches the pattern; Exclude is the plain complement of the match.
% and _ in the value are literal characters, not SQL LIKE wildcards."""
import pytest

from tests.compiler.test_sheet import compile_sheet, field_index, measure, pill, sheet, workbook


def _regions(engine, wildcard, exclude=False, ctx=False, field="Region"):
    flt = {"field": pill(field), "kind": "wildcard", "wildcard": wildcard, "exclude": exclude, "context": ctx,
           "show": False}
    result = compile_sheet(workbook(), sheet(columns=[pill(field)], rows=[measure("Sales")], filters=[flt]), engine=engine)
    i = field_index(result, field)
    return sorted(r[i] for r in result["rows"])


@pytest.mark.parametrize("match,value,expected", [
    ("contains", "st", ["East", "West"]),
    ("starts_with", "S", ["South"]),
    ("ends_with", "th", ["North", "South"]),
    ("exactly", "East", ["East"]),
    ("exactly", "Eas", []),
    ("contains", "", ["East", "North", "South", "West"]),   # empty pattern matches everything (Tableau shows all)
])
def test_wildcard_match(engine, match, value, expected):
    assert _regions(engine, {"match": match, "value": value}) == expected


def test_wildcard_exclude(engine):
    assert _regions(engine, {"match": "contains", "value": "st"}, exclude=True) == ["North", "South"]


@pytest.mark.parametrize("value", ["%", "_", "E%t", "Ea_t"])
def test_like_characters_are_literal(engine, value):
    assert _regions(engine, {"match": "contains", "value": value}) == []


def test_wildcard_as_context_filter_runs_before_a_fixed_lod(engine):
    calcs = [{"datasource": "ds_test_sales", "name": "Region Total", "formula": "{FIXED [Region] : SUM([Sales])}"}]
    flt = {"field": pill("Customer"), "kind": "wildcard", "wildcard": {"match": "starts_with", "value": "A"},
           "exclude": False, "context": True, "show": False}
    spec = sheet(columns=[pill("Region")], rows=[measure("Region Total", "AVG")], filters=[flt])
    result = compile_sheet(workbook(calcs=calcs), spec, engine=engine)
    r, v = field_index(result, "Region"), field_index(result, "Region Total")
    # only Ann's orders (East: 100 + 300) survive the context filter, so East's FIXED total is 400, not 600
    assert {row[r]: row[v] for row in result["rows"]} == {"East": pytest.approx(400.0)}
