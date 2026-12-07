# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 rem-m13-f30: spatial functions in formulas are reported red, never a crash."""
from chartlane.importer.convert import import_bytes
from chartlane.importer.spatial import spatial_functions
from .conftest import corpus_bytes


def test_finds_functions_sorted_and_unique_case_insensitive():
    assert spatial_functions("DISTANCE(MAKEPOINT([lat],[lon]), MAKEPOINT(1,2), 'km')") == ["DISTANCE", "MAKEPOINT"]
    assert spatial_functions("makepoint(1,2) + Buffer(x, 1, 'km') + AREA(y) + MAKELINE(a, b) + INTERSECTS(a, b)") == \
        ["AREA", "BUFFER", "INTERSECTS", "MAKELINE", "MAKEPOINT"]


def test_ignores_strings_comments_and_longer_names():
    assert spatial_functions("'MAKEPOINT(' + [a]") == [] and spatial_functions('"DISTANCE(x)"') == []
    assert spatial_functions("// BUFFER(x)\n1") == [] and spatial_functions("/* AREA(x) */ 1") == []
    assert spatial_functions("MYDISTANCE([x]) + AREA_TOTAL + [DISTANCE]") == []


def test_import_reports_red_and_keeps_the_calc():
    res = import_bytes(corpus_bytes("spatial_calcs.twb"), "s.twb")
    wb, rep = res["workbook"], res["report"]
    assert [c["name"] for c in wb["calcs"]] == ["Distance km", "Area Note"]
    red = [e for e in rep["entries"] if e.get("code") == "spatial_function_not_supported"]
    assert [(e["kind"], e["name"], e["status"]) for e in red] == [("calc", "orders (shop)/Distance km", "red")]
    assert "DISTANCE" in red[0]["message"] and "MAKEPOINT" in red[0]["message"]
    assert rep["status"] == "red" and any(s["code"] == "spatial_function_not_supported" and s["action"] for s in rep["summary"])
