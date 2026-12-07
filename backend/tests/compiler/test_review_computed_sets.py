# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test: computed sets.

The importer now emits, next to plain member sets, computed sets in datasources[].sets:
  {"name": "Top Regions", "field": "Region", "exclude": false, "top": {"n": 1 | "nParam": "Top N", "by": {"field": "Sales", "agg": "SUM"}, "direction": "top"|"bottom"}}
  {"name": "Big Regions", "field": "Region", "exclude": false, "condition": "SUM([Sales]) > 500"}
Semantics (Tableau's): a set is a boolean (In/Out) FIELD over the members of `field`; membership is computed over the whole filtered data, NOT per
view: top N = the N members with the highest (lowest for "bottom") `agg(by.field)` aggregated per member; a condition set = the members for which the
aggregate expression (grouped by `field`) is true. `exclude` flips membership. Using the set: as a dimension pill (shown In/Out, as Tableau does), as a categorical
filter on In/Out, and in formulas as [Top Regions]. The engine owns this (it compiles sets as fields, like groups and bins)."""
import pytest

from chartlane.compiler.sheet import compile_sheet

# conftest `engine` table `sales` (Region sums: South 700, East 600, West 600, North 310 (one NULL sale))


def pill(field, agg="NONE", discrete=True):
    return {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}


def workbook(sets, params=None):
    return {"datasources": [{"id": "d", "name": "D", "sets": sets}], "calcs": [], "parameters": params or []}


def sheet(rows, flt=None):
    return {"datasource": "d", "rows": rows, "columns": [pill("Sales", "SUM", False)], "marks": {"type": "bar"}, "filters": flt or [],
            "measureValues": [], "sort": [{"field": "Region", "by": "alpha", "direction": "asc"}]}


# Display follows Tableau (M5t, planner decision): every set is "In"/"Out" as a dimension pill and in a filter card, boolean in formulas.
def in_set(name, value="In"):
    return {"field": pill(name), "kind": "categorical", "context": False, "values": [value], "exclude": False, "show": False}


def regions(res):
    return [r[res["columns"].index(next(c for c in res["columns"] if c["field"] == "Region"))] for r in res["rows"]]


TOP1 = {"name": "Top Regions", "field": "Region", "exclude": False, "top": {"n": 1, "by": {"field": "Sales", "agg": "SUM"}, "direction": "top"}}
BOTTOM1 = {"name": "Bottom Regions", "field": "Region", "exclude": False, "top": {"n": 1, "by": {"field": "Sales", "agg": "SUM"}, "direction": "bottom"}}
BIG = {"name": "Big Regions", "field": "Region", "exclude": False, "condition": "SUM([Sales]) > 500"}


def test_top_n_set_as_filter(engine):
    res = compile_sheet(workbook([TOP1]), sheet([pill("Region")], [in_set("Top Regions")]), engine=engine)
    assert regions(res) == ["South"]


def test_bottom_n_set_as_filter(engine):
    res = compile_sheet(workbook([BOTTOM1]), sheet([pill("Region")], [in_set("Bottom Regions")]), engine=engine)
    assert regions(res) == ["North"]


def test_condition_set_as_filter_and_excluded_flip(engine):
    assert regions(compile_sheet(workbook([BIG]), sheet([pill("Region")], [in_set("Big Regions")]), engine=engine)) == ["East", "South", "West"]
    flipped = dict(BIG, exclude=True)
    assert regions(compile_sheet(workbook([flipped]), sheet([pill("Region")], [in_set("Big Regions")]), engine=engine)) == ["North"]


def test_top_n_by_parameter(engine):
    params = [{"name": "Top N", "type": "integer", "value": 2, "allowed": {"kind": "all"}}]
    s = dict(TOP1, top={"nParam": "Top N", "by": {"field": "Sales", "agg": "SUM"}, "direction": "top"})
    res = compile_sheet(workbook([s], params), sheet([pill("Region")], [in_set("Top Regions")]), engine=engine)
    assert "South" in regions(res) and len(regions(res)) == 2


def test_set_as_a_dimension_gives_in_out_per_member(engine):
    res = compile_sheet(workbook([TOP1]), sheet([pill("Region"), pill("Top Regions")]), engine=engine)
    names = [c["field"] for c in res["columns"]]
    got = {r[names.index("Region")]: r[names.index("Top Regions")] for r in res["rows"]}
    assert got == {"East": "Out", "North": "Out", "South": "In", "West": "Out"}
