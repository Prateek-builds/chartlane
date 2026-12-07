# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test for Sheet Spec v0.2 data-source fields: groups, sets, bins, aliases (contracts/sheet-spec.md). Uses the `engine` fixture (tests/conftest.py).

Tableau rules encoded here
* group: members of one group collapse to the group name; members not in any group keep their own value, or become
  "Other" when includeOther is true; NULL stays NULL. It is a dimension (string) usable on any shelf/filter/calc.
* set: a boolean in/out field. On a shelf it shows the strings "In" and "Out"; in a calc it is TRUE/FALSE.
  exclude=true inverts membership. NULL members are Out.
* bin: FLOOR((x - peg) / size) * size (numeric result; negatives floor toward -inf; NULL stays NULL). Dimension.
* aliases: DISPLAY only. Result rows keep the raw values (so filters, selection and actions round-trip) and the column
  carries the map in columns[i]["alias"]; an unmapped value is absent from the map.
"""
import pytest

from tests.compiler.test_sheet import DS, compile_sheet, field_index, measure, pill, sheet


def wb(**ds_extra):
    d = {"id": DS, "name": "Test Sales"}
    d.update(ds_extra)
    return {"datasources": [d], "calcs": [], "parameters": []}


def by(result, dim, val="Sales"):
    i, j = field_index(result, dim), field_index(result, val)
    return {row[i]: row[j] for row in result["rows"]}


def test_group_collapses_members(engine):
    w = wb(groups=[{"name": "Region (group)", "field": "Region", "members": {"Coast": ["East", "West"]}, "includeOther": False}])
    r = compile_sheet(w, sheet(columns=[pill("Region (group)")], rows=[measure("Sales")]), engine=engine)
    assert by(r, "Region (group)") == {"Coast": pytest.approx(1200.0), "South": pytest.approx(700.0), "North": pytest.approx(310.0)}


def test_group_other(engine):
    w = wb(groups=[{"name": "G", "field": "Region", "members": {"Coast": ["East", "West"]}, "includeOther": True}])
    r = compile_sheet(w, sheet(columns=[pill("G")], rows=[measure("Sales")]), engine=engine)
    assert by(r, "G") == {"Coast": pytest.approx(1200.0), "Other": pytest.approx(1010.0)}


def test_group_field_usable_in_a_filter_and_a_calc(engine):
    w = wb(groups=[{"name": "G", "field": "Region", "members": {"Coast": ["East", "West"]}, "includeOther": True}])
    w["calcs"] = [{"datasource": DS, "name": "Is Coast", "formula": "[G] = 'Coast'"}]
    flt = {"field": pill("G"), "kind": "categorical", "values": ["Other"], "exclude": False, "context": False, "show": False}
    r = compile_sheet(w, sheet(columns=[pill("Region")], rows=[measure("Sales")], filters=[flt]), engine=engine)
    assert set(by(r, "Region")) == {"South", "North"}
    r = compile_sheet(w, sheet(columns=[pill("Is Coast", discrete=True)], rows=[measure("Sales")]), engine=engine)
    assert by(r, "Is Coast") == {True: pytest.approx(1200.0), False: pytest.approx(1010.0)}


def test_set_on_shelf_shows_in_out(engine):
    w = wb(sets=[{"name": "Top Customers", "field": "Customer", "members": ["Ann", "Gus"], "exclude": False}])
    r = compile_sheet(w, sheet(columns=[pill("Top Customers")], rows=[measure("Sales")]), engine=engine)
    assert by(r, "Top Customers") == {"In": pytest.approx(100 + 300 + 60 + 250), "Out": pytest.approx(2210 - 710)}


def test_set_exclude_inverts_and_works_in_a_calc(engine):
    w = wb(sets=[{"name": "S", "field": "Customer", "members": ["Ann", "Gus"], "exclude": True}])
    w["calcs"] = [{"datasource": DS, "name": "Flag", "formula": "IF [S] THEN 'in' ELSE 'out' END"}]
    r = compile_sheet(w, sheet(columns=[pill("Flag")], rows=[measure("Sales")]), engine=engine)
    assert by(r, "Flag") == {"in": pytest.approx(1500.0), "out": pytest.approx(710.0)}


def test_bins(engine):
    w = wb(bins=[{"name": "Sales (bin)", "field": "Sales", "size": 100, "sizeParam": None}])
    r = compile_sheet(w, sheet(columns=[pill("Sales (bin)")], rows=[measure("Quantity", "SUM")]), engine=engine)
    got = by(r, "Sales (bin)", "Quantity")
    # sales 100,200,300,150,400,50,80,500,120,60,250,NULL -> bins 100,200,300,100,400,0,0,500,100,0,200,NULL
    assert got[0] == 5 + 2 + 3 and got[100] == 1 + 1 + 1 and got[200] == 2 + 2 and got[300] == 3 and got[400] == 4 and got[500] == 5
    assert got[None] == 1
    assert set(got) == {0, 100, 200, 300, 400, 500, None}


def test_bin_size_from_parameter(engine):
    w = wb(bins=[{"name": "B", "field": "Sales", "size": 100, "sizeParam": "Bin Size"}])
    w["parameters"] = [{"name": "Bin Size", "type": "integer", "value": 250, "allowed": {"kind": "all"}}]
    r = compile_sheet(w, sheet(columns=[pill("B")], rows=[measure("Quantity", "SUM")]), engine=engine)
    assert set(by(r, "B", "Quantity")) == {0, 250, 500, None}


def test_aliases_are_display_only(engine):
    w = wb(fields={"Region": {"aliases": {"East": "Eastern", "South": "Southern"}}})
    flt = {"field": pill("Region"), "kind": "categorical", "values": ["East"], "exclude": False, "context": False, "show": False}
    r = compile_sheet(w, sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert set(by(r, "Region")) == {"East", "West", "South", "North"}              # raw values in the rows
    col = r["columns"][field_index(r, "Region")]
    assert col["alias"] == {"East": "Eastern", "South": "Southern"}
    r = compile_sheet(w, sheet(columns=[pill("Region")], rows=[measure("Sales")], filters=[flt]), engine=engine)
    assert set(by(r, "Region")) == {"East"}                                          # filters use the raw value
    # v0.1 files without aliases still carry no alias key
    r = compile_sheet(wb(), sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert not r["columns"][field_index(r, "Region")].get("alias")
