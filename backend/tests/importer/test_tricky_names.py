# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 rem-m13-n10: unicode/escaped names, hidden fields, calc cycles, dashboards inside dashboards, on a synthetic file."""
from chartlane.importer.convert import import_bytes
from chartlane.importer.cycles import find_cycles
from .conftest import corpus_bytes


def imp():
    return import_bytes(corpus_bytes("tricky_names.twb"), "t.twb")


def codes(res, status=None):
    return [(e["code"], e["name"]) for e in res["report"]["entries"] if e.get("code") and (status is None or e["status"] == status)]


def test_unicode_and_escaped_bracket_names_and_hidden_fields():
    wb = imp()["workbook"]
    ds = wb["datasources"][0]
    assert list(ds["fields"]) == ["Région", "Prix (€)", "Café [x]", "interne"]
    assert ds["fields"]["interne"]["hidden"] is True and ds["fields"]["Région"]["hidden"] is False
    calcs = {c["name"]: c["formula"] for c in wb["calcs"]}
    assert calcs["Marge €"] == "SUM([Prix (€)]) - SUM([Café [x]]])"          # formula text kept exactly as written
    s = wb["sheets"]["Marge par région"]
    assert s["rows"][0]["field"] == "Région" and s["columns"][0]["field"] == "Marge €"


def test_calc_cycles_are_red_and_named():
    res = imp()
    red = [(c, n) for c, n in codes(res, "red") if c == "calc_cycle"]
    assert sorted(n for _, n in red) == ["Données (FR)/Cycle A", "Données (FR)/Cycle B"]
    msg = [e["message"] for e in res["report"]["entries"] if e.get("code") == "calc_cycle"][0]
    assert "Cycle A" in msg and "Cycle B" in msg and res["report"]["status"] == "red"
    assert not [1 for c, n in codes(res) if c == "calc_cycle" and "Marge" in n]


def test_find_cycles_unit():
    calcs = [{"name": "A", "formula": "[B] + 1"}, {"name": "B", "formula": "[A] * 2"}, {"name": "C", "formula": "[C] + [Sales]"},
             {"name": "D", "formula": "[A] + '[D]'  // [D]"}, {"name": "E", "formula": "[Parameters].[A] + 1"}]
    assert find_cycles(calcs) == [["A", "B"], ["C"]]
    assert find_cycles([{"name": "X", "formula": "SUM([Sales])"}]) == []


def test_dashboard_inside_a_dashboard_is_a_nested_reference_not_a_sheet():
    res = imp()
    z = {x["id"]: x for x in res["workbook"]["dashboards"]["Accueil"]["zones"]}
    assert (z["11"]["type"], z["11"]["sheet"]) == ("sheet", "Marge par région")
    assert z["12"]["type"] == "dashboard" and z["12"]["dashboard"] == "Détail" and "sheet" not in z["12"]
    assert ("zone_nested_dashboard", "Accueil/12") in [(c, n) for c, n in codes(res, "amber")]
