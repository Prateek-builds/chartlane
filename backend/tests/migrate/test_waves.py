# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import copy

import pytest

from chartlane.migrate.analysis import analyze
from chartlane.migrate.inventory import collect_inventory
from chartlane.migrate.waves import plan_waves


@pytest.fixture
def world(tableau, tmp_path):
    inv = collect_inventory(tableau)
    return inv, analyze(tableau, inv, str(tmp_path))


def test_default_single_wave(world):
    inv, a = world
    p = plan_waves(inv, a)
    w = p["waves"][0]
    assert [x["name"] for x in p["waves"]] == ["Wave 1"]
    assert w["workbooks"] == ["w1", "w3", "w5", "w2", "w6", "w7"]            # views desc, ties by name
    assert w["datasources"] == ["d1"] and w["projects"] == ["p4", "p1", "p2", "p3"]   # sorted by path, parents included
    assert w["views"] == 617 + 200 + 70 + 70 + 40 + 0 and w["colours"] == {"green": 2, "amber": 4, "red": 0}
    ex = {(e["id"], e["kind"]): e["reason"] for e in p["excluded"]}
    assert ex[("w4", "workbook")] == "colour red above maxColour amber" and ex[("w8", "workbook")].startswith("analysis error:")
    assert ("d2", "datasource") not in ex                                      # nobody needs it
    assert p["summary"] == {"workbooks": 8, "planned": 6, "excluded": 2, "byColour": {"green": 2, "amber": 4, "red": 2}}


def test_two_waves_by_project_colour_views_and_limit(world):
    inv, a = world
    rules = {"waves": [{"name": "Pilot", "projects": ["Ops"], "maxColour": "green"},
                       {"name": "Rest", "projects": [], "minViews": 10, "maxColour": "amber", "limit": 3}]}
    p = plan_waves(inv, a, rules=rules)
    assert [w["name"] for w in p["waves"]] == ["Pilot", "Rest"]
    assert p["waves"][0]["workbooks"] == ["w3"]
    assert p["waves"][1]["workbooks"] == ["w1", "w5", "w2"] and p["waves"][1]["datasources"] == ["d1"]
    ex = {e["id"]: e["reason"] for e in p["excluded"]}
    assert ex["w6"] == "over limit 3 of Rest" and ex["w7"] == "below minViews 10"
    assert ex["w4"] == "colour red above maxColour amber"


def test_project_prefix_matching_and_no_wave_matches(world):
    inv, a = world
    p = plan_waves(inv, a, rules={"waves": [{"name": "Fin", "projects": ["Finance"]}]})
    assert p["waves"][0]["workbooks"] == ["w1", "w5", "w2"]                      # Finance and Finance/Sales
    ex = {e["id"]: e["reason"] for e in p["excluded"]}
    assert ex["w3"] == "no wave matches project Ops" and ex["w7"] == "no wave matches project Archive"


def test_usage_overrides_inventory_views(world):
    inv, a = world
    usage = {"analytics/RetailExasol": {"views": 5}}
    rules = {"waves": [{"name": "W", "projects": [], "minViews": 10}]}
    p = plan_waves(inv, a, usage=usage, rules=rules)
    assert "w1" not in p["waves"][0]["workbooks"] and {e["id"]: e["reason"] for e in p["excluded"]}["w1"] == "below minViews 10"


def test_red_datasource_blocks_dependents(world):
    inv, a = world
    a = copy.deepcopy(a)
    a["datasources"]["d1"]["status"] = "red"
    p = plan_waves(inv, a)
    assert "w5" not in p["waves"][0]["workbooks"] and p["waves"][0]["datasources"] == []
    assert {e["id"]: e["reason"] for e in p["excluded"]}["w5"] == "depends on red data source Shared Sales"


def test_deterministic(world):
    inv, a = world
    assert plan_waves(inv, a) == plan_waves(copy.deepcopy(inv), copy.deepcopy(a))


def test_datasources_flag_brings_certified_sources_of_matching_projects(world):
    inv, a = world
    rules = {"waves": [{"name": "Ops only", "projects": ["Ops"], "datasources": True}, {"name": "Fin", "projects": ["Finance"], "datasources": True}]}
    p = plan_waves(inv, a, rules=rules)
    assert p["waves"][0]["datasources"] == []                    # no certified source lives under Ops
    assert p["waves"][1]["datasources"] == ["d1"]               # Shared Sales is certified and in Finance
    assert "d2" not in p["waves"][1]["datasources"]            # not certified and in Archive
