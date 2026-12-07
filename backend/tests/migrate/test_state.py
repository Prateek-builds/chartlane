# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

from chartlane.migrate.state import MigrationState


def test_set_get_append_persist_and_atomic(tmp_path):
    p = tmp_path / "s" / "state.json"
    s = MigrationState(str(p))
    assert s.get("x") is None and s.get("x", 5) == 5
    s.set("a", {"b": 1})
    s.append("moves", {"n": 1})
    s.append("moves", {"n": 2})
    again = MigrationState(str(p))
    assert again.get("a") == {"b": 1} and again.get("moves") == [{"n": 1}, {"n": 2}]
    assert not list(p.parent.glob("*.tmp")) and json.loads(p.read_text())["a"] == {"b": 1}


def test_id_map_is_live_and_persisted(tmp_path):
    s = MigrationState(str(tmp_path / "state.json"))
    m = s.id_map("workbooks")
    m["w1"] = 7
    s.set("touch", 1)
    assert MigrationState(str(tmp_path / "state.json")).id_map("workbooks") == {"w1": 7}
    assert s.id_map("workbooks") is m


def test_missing_and_corrupt_file_give_empty_state(tmp_path):
    assert MigrationState(str(tmp_path / "nope.json")).data == {}
    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    assert MigrationState(str(bad)).data == {}


def test_summary_for_the_dashboard(tmp_path):
    s = MigrationState(str(tmp_path / "state.json"))
    s.set("inventory", {"workbooks": [{"id": "w1", "name": "A", "projectPath": "P", "viewCount": 10},
                                      {"id": "w2", "name": "B", "projectPath": "P", "viewCount": 5},
                                      {"id": "w3", "name": "C", "projectPath": "Q", "viewCount": 1}],
                        "datasources": [{"id": "d1", "name": "DS", "projectPath": "P"}]})
    s.set("analysis", {"workbooks": {"w1": {"status": "green", "codes": []}, "w2": {"status": "amber", "codes": ["style_unmapped", "folders_not_mapped"]},
                                     "w3": {"status": "red", "codes": ["relationships_not_in_phase_one"], "error": None}},
                       "datasources": {"d1": {"status": "green"}}})
    s.set("plan", {"waves": [{"name": "Wave 1", "workbooks": ["w1", "w2"], "datasources": ["d1"]}],
                   "excluded": [{"id": "w3", "kind": "workbook", "name": "C", "reason": "colour red above maxColour amber"}]})
    s.id_map("workbooks")["w1"] = 11
    s.set("parity", {"w1": {"V1": {"status": "match"}, "V2": {"status": "diff"}}, "w2": {"V": {"status": "match"}}})
    out = s.summary()
    w = out["waves"][0]
    assert w["name"] == "Wave 1"
    assert w["workbooks"][0] == {"id": "w1", "name": "A", "projectPath": "P", "colour": "green", "views": 10, "moved": True,
                                 "chartlaneId": 11, "parity": "diff", "codes": []}
    assert w["workbooks"][1]["codes"] == ["style_unmapped", "folders_not_mapped"]
    assert out["excluded"] == [{"id": "w3", "kind": "workbook", "name": "C", "reason": "colour red above maxColour amber", "colour": "red",
                                "codes": ["relationships_not_in_phase_one"], "projectPath": "Q"}]
    assert w["workbooks"][1]["moved"] is False and w["workbooks"][1]["parity"] == "match" and w["workbooks"][1]["chartlaneId"] is None
    assert w["datasources"] == [{"id": "d1", "name": "DS", "projectPath": "P", "colour": "green", "moved": False, "chartlaneId": None}]
    assert out["totals"] == {"workbooks": 2, "moved": 1, "parityMatch": 1, "parityDiff": 1, "parityPending": 0,
                             "byColour": {"green": 1, "amber": 1, "red": 0}}


def test_summary_of_empty_state(tmp_path):
    out = MigrationState(str(tmp_path / "x.json")).summary()
    assert out["waves"] == [] and out["excluded"] == [] and out["totals"]["workbooks"] == 0
