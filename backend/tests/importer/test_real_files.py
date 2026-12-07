# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The importer on real, public Tableau files (demo/synthetic-tableau/real/, see SOURCES.md): written by Tableau Desktop 8-2021."""
import pytest

from chartlane.importer.dashboard import parse_actions
from chartlane.importer.convert import build_context
from .conftest import REAL, REAL_FILES, corpus_root, new_report
from .test_convert_synthetic import independent_inventory

pytestmark = pytest.mark.skipif(not all((REAL / n).exists() for n in REAL_FILES), reason="real files not fetched")


def rcodes(res, status=None):
    return sorted(e["code"] for e in res["report"]["entries"] if e.get("code") and (status is None or e["status"] == status))


@pytest.mark.parametrize("name", REAL_FILES)
def test_imports_without_error_and_every_element_is_reported(imported, name):
    res = imported(name)
    rep = res["report"]
    assert rep["status"] in ("green", "amber", "red") and rep["entries"]
    if not name.endswith("x"):
        inv = independent_inventory(name)
        assert rep["inventory"] == inv
        for kind, n in inv.items():
            assert len({e["name"] for e in rep["entries"] if e["kind"] == kind}) == n, (name, kind)


@pytest.mark.parametrize("name", ["datasource_test.twb", "ephemeral_field.twb", "unicode.tds"])
def test_simple_real_files_are_green(imported, name):
    assert imported(name)["report"]["status"] == "green"


def test_special_characters_in_names_survive(imported):
    wb = imported("unicode.tds")["workbook"]
    assert "Today's Date" in wb["datasources"][0]["fields"]


def test_filtering_dashboard_root_zone_is_a_container(imported):
    res = imported("filtering.twb")
    z = {x["id"]: x for x in res["workbook"]["dashboards"]["setTest"]["zones"]}
    assert z["4"]["type"] == "container" and z["3"]["sheet"] == "Sheet 1" and z["5"]["sheet"] == "Sheet 2"
    assert "zone_unsupported" not in rcodes(res)
    assert rcodes(res, "red") == ["connection_unsupported"]  # SQL Server is not in phase one
    assert "style_unmapped" not in rcodes(res)                                # mark labels (mark-labels-show / -cull) are mapped now
    assert res["workbook"]["sheets"]["Sheet 1"]["marks"]["labelOptions"] == {"show": True, "cull": True}


def test_shapes_relationships_set_and_excel(imported):
    res = imported("shapes_test.twb")
    assert {"connection_unsupported"} <= set(rcodes(res, "red")) and "relationships_not_in_phase_one" not in rcodes(res) and "set_not_supported" not in rcodes(res)   # the Top-N-by-parameter set is imported now (M13g)
    ds = res["workbook"]["datasources"][0]
    assert ds["relation"]["type"] == "table" and ds["relation"]["table"] == "[Orders$]"  # the legacy single-table view
    assert res["report"]["status"] == "red" and len(ds["bins"]) >= 0


def test_real_highlight_action_uses_field_captions_and_sheet_target():
    root = corpus_root("shapes_test.twb")
    rep = new_report()
    acts = parse_actions(root, build_context(root), rep)
    assert [(a["type"], a["source"], a["targets"], a["fields"], a["on"], a["clear"]) for a in acts] == \
        [("highlight", ["Sheet 1"], ["Sheet 1"], ["Category"], "select", "show_all")]


def test_cross_connection_join_is_federation_amber(imported):
    res = imported("multiple_connections.twb")
    assert "cross_connection_join" in rcodes(res, "amber") and "join_as_sql" not in rcodes(res)
    assert "published_source_reference" in rcodes(res, "amber")


@pytest.mark.parametrize("name", ["TABLEAU_10_TWBX.twbx", "Cache.twbx"])
def test_old_tde_extracts_are_amber_not_a_crash(imported, name):
    res = imported(name)
    assert "tde_not_supported" in rcodes(res, "amber") and res["report"]["counts"]["red"] == 0
    ds = [d for d in res["workbook"]["datasources"] if d["connection"]["kind"] == "extract"][0]
    assert ds["connection"]["mode"] == "extract" and ds["extract"]["hyper"].endswith(".tde")
    assert ds["extract"].get("parquet") in (None, "")


def test_tiled_children_of_a_basic_root_without_a_flow_are_not_floating(imported):
    z = {x["id"]: x for x in imported("filtering.twb")["workbook"]["dashboards"]["setTest"]["zones"]}
    assert z["3"]["floating"] is False and z["5"]["floating"] is False
    z = {x["id"]: x for x in imported("retail_exasol.twb")["workbook"]["dashboards"]["Overview"]["zones"]}
    assert z["15"]["floating"] is True and z["7"]["floating"] is False  # a flow sibling exists: the others float


# Exact status, counts and non-green codes per real file (M18 final-9). A change here is a change in S1: look at it before updating.
EXPECTED = {
    "datasource_test.twb": ("green", (4, 0, 0), []),
    "ephemeral_field.twb": ("green", (4, 0, 0), []),
    "unicode.tds": ("green", (2, 0, 0), []),
    "filtering.twb": ("red", (8, 0, 1), ["connection_unsupported"]),
    "multiple_connections.twb": ("amber", (0, 2, 0), ["cross_connection_join", "published_source_reference"]),
    "shapes_test.twb": ("red", (11, 0, 1), ["connection_unsupported"]),   # Top Customers by Profit is a computed set now
    "TABLEAU_10_TWBX.twbx": ("amber", (1, 3, 0), ["extract_no_origin", "sheet_datasource_defaulted", "tde_not_supported"]),  # an empty sheet is reported now (M13f)
    "Cache.twbx": ("amber", (8, 2, 0), ["extract_no_origin", "tde_not_supported"]),
}


@pytest.mark.parametrize("name", REAL_FILES)
def test_exact_counts_codes_and_actionable_summary_per_real_file(imported, name):
    rep = imported(name)["report"]
    status, (g, a, r), codes = EXPECTED[name]
    assert (rep["status"], rep["counts"]["green"], rep["counts"]["amber"], rep["counts"]["red"]) == (status, g, a, r)
    assert sorted({e["code"] for e in rep["entries"] if e.get("code") and e["status"] != "green"}) == codes
    assert sorted(s["code"] for s in rep["summary"]) == codes
    assert all(s["action"] for s in rep["summary"]) and rep["needsRealSample"] == []
    assert not [e for e in rep["entries"] if e["status"] != "green" and not e.get("message")]     # every non-green element says why
