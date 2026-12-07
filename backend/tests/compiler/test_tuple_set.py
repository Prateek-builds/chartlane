# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-select-3: combined-field sets (fields + tuples) and sets combined from other sets (union / intersect / except)."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import calc, field_index, measure, pill, sheet, workbook

TOTAL = sum(r[5] or 0 for r in SALES)


def sales_where(test):
    return sum((r[5] or 0) for r in SALES if test(r[1], r[2]))


def wb(*sets, calcs=()):
    w = workbook(calcs=list(calcs))
    w["datasources"][0]["sets"] = list(sets)
    return w


PAIR = {"name": "Pair", "fields": ["Region", "Category"], "tuples": [["East", "Furniture"], ["West", "Office"]]}
BY_SET = lambda r, col="Pair": {row[field_index(r, col)]: row[field_index(r, "Sales")] for row in r["rows"]}


def test_combined_field_set_is_an_in_out_dimension(engine):
    r = compile_sheet(wb(PAIR), sheet(columns=[pill("Pair")], rows=[measure("Sales")]), engine=engine)
    inside = sales_where(lambda g, c: (g, c) in {("East", "Furniture"), ("West", "Office")})
    assert BY_SET(r) == {"In": pytest.approx(inside), "Out": pytest.approx(TOTAL - inside)}


def test_exclude_flips_in_and_out(engine):
    r = compile_sheet(wb(dict(PAIR, exclude=True)), sheet(columns=[pill("Pair")], rows=[measure("Sales")]), engine=engine)
    inside = sales_where(lambda g, c: (g, c) in {("East", "Furniture"), ("West", "Office")})
    assert BY_SET(r) == {"In": pytest.approx(TOTAL - inside), "Out": pytest.approx(inside)}


def test_set_is_a_boolean_in_formulas(engine):
    w = wb(PAIR, calcs=[calc("Pair Sales", "IF [Pair] THEN [Sales] ELSE 0 END")])
    r = compile_sheet(w, sheet(rows=[measure("Pair Sales", agg="SUM")]), engine=engine)
    assert r["rows"][0][field_index(r, "Pair Sales")] == pytest.approx(
        sales_where(lambda g, c: (g, c) in {("East", "Furniture"), ("West", "Office")}))


def test_in_member_filter_shows_members_in_set(engine):
    flt = {"kind": "categorical", "field": {"field": "Pair", "agg": "NONE", "discrete": True}, "values": ["In"]}
    r = compile_sheet(wb(PAIR), sheet(columns=[pill("Region"), pill("Category")], rows=[measure("Sales")], filters=[flt]),
                      engine=engine)
    assert sorted((row[field_index(r, "Region")], row[field_index(r, "Category")]) for row in r["rows"]) == [
        ("East", "Furniture"), ("West", "Office")]


def test_null_member_in_a_tuple_set(engine):
    w = wb({"name": "NS", "fields": ["Nullable Region", "Category"], "tuples": [[None, "Furniture"]]},
           calcs=[calc("Nullable Region", "IF [Region] = 'North' THEN NULL ELSE [Region] END")])
    r = compile_sheet(w, sheet(columns=[pill("NS")], rows=[measure("Quantity")]), engine=engine)
    got = {row[field_index(r, "NS")]: row[field_index(r, "Quantity")] for row in r["rows"]}
    # North Furniture is order 12 (quantity 1); no other row has a NULL Nullable Region
    assert got == {"In": 1, "Out": sum(x[7] for x in SALES) - 1}


A = {"name": "A", "field": "Region", "members": ["East", "West"]}
B = {"name": "B", "field": "Region", "members": ["West", "South"]}


@pytest.mark.parametrize("op,test", [
    ("union", lambda g: g in ("East", "West", "South")),
    ("intersect", lambda g: g == "West"),
    ("except", lambda g: g == "East"),
])
def test_combined_sets_union_intersect_except(engine, op, test):
    w = wb(A, B, {"name": "C", "combine": {"op": op, "sets": ["A", "B"]}})
    r = compile_sheet(w, sheet(columns=[pill("C")], rows=[measure("Sales")]), engine=engine)
    inside = sales_where(lambda g, c: test(g))
    assert 0 < inside < TOTAL
    assert BY_SET(r, "C") == {"In": pytest.approx(inside), "Out": pytest.approx(TOTAL - inside)}


def test_tuple_set_combined_with_a_member_set(engine):
    w = wb(PAIR, {"name": "Cat", "field": "Category", "members": ["Furniture"]},
           {"name": "Both", "combine": {"op": "intersect", "sets": ["Pair", "Cat"]}})
    r = compile_sheet(w, sheet(columns=[pill("Both")], rows=[measure("Sales")]), engine=engine)
    inside = sales_where(lambda g, c: (g, c) == ("East", "Furniture"))
    assert BY_SET(r, "Both")["In"] == pytest.approx(inside)


@pytest.mark.parametrize("bad,message", [
    ({"fields": []}, "non-empty fields"),
    ({"fields": ["Region", "Category"], "tuples": [["East"]]}, "one value per field"),
    ({"combine": {"op": "xor", "sets": ["A", "B"]}}, "union, intersect or except"),
    ({"combine": {"op": "union", "sets": ["A"]}}, "at least two"),
])
def test_bad_set_specs_are_clear_errors(engine, bad, message):
    w = wb(A, B, dict({"name": "Bad"}, **bad))
    with pytest.raises(FormulaError, match=message):
        compile_sheet(w, sheet(columns=[pill("Bad")], rows=[measure("Sales")]), engine=engine)


def test_a_long_tuple_set_compiles_and_renders_on_every_dialect(engine):
    from chartlane.compiler.dialects import render

    rows = [["R%d" % i, "C%d" % i] for i in range(1100)] + [["East", "Furniture"]]
    big = {"name": "Big", "fields": ["Region", "Category"], "tuples": rows}
    r = compile_sheet(wb(big), sheet(columns=[pill("Big")], rows=[measure("Quantity", agg="SUM")]), engine=engine)
    got = {row[field_index(r, "Big")]: row[field_index(r, "Quantity")] for row in r["rows"]}
    assert got["In"] == sum(x[7] for x in SALES if (x[1], x[2]) == ("East", "Furniture"))
    for dialect in ("postgres", "trino", "mysql", "exasol"):
        assert "R1099" in render(r["sql"], dialect)
