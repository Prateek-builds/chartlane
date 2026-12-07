# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.importer.report import Report, render_html, render_markdown


def make():
    r = Report("demo.twb", "twb")
    r.add("worksheet", "S1", "green")
    r.add("zone", "D/1", "amber", "zone_web", "web page <b>kept</b> as a link")
    r.add("action", "A1", "red", "action_unsupported", "set actions are not supported")
    return r


def test_status_is_worst_and_counts():
    d = make().to_dict()
    assert d["file"] == "demo.twb" and d["kind"] == "twb"
    assert d["status"] == "red"
    assert d["counts"] == {"green": 1, "amber": 1, "red": 1}
    assert d["entries"][1] == {"kind": "zone", "name": "D/1", "status": "amber", "code": "zone_web",
                               "message": "web page <b>kept</b> as a link"}
    assert d["inventory"] == {}


def test_empty_report_is_green():
    assert Report("x.tds", "tds").to_dict()["status"] == "green"


def test_amber_and_red_need_a_code_and_status_must_be_valid():
    r = Report("x.twb", "twb")
    with pytest.raises(ValueError):
        r.add("calc", "a", "red")
    with pytest.raises(ValueError):
        r.add("calc", "a", "blue", "x")


def test_ensure_adds_green_only_when_missing():
    r = Report("x.twb", "twb")
    r.add("calc", "ds/a", "amber", "bin_to_calc", "m")
    r.ensure("calc", "ds/a")
    r.ensure("calc", "ds/b")
    assert [(e["name"], e["status"]) for e in r.entries] == [("ds/a", "amber"), ("ds/b", "green")]


def test_inventory_is_kept():
    r = Report("x.twb", "twb")
    r.inventory["worksheet"] = 3
    assert r.to_dict()["inventory"] == {"worksheet": 3}


def test_markdown_lists_reasons_grouped_by_status():
    md = render_markdown(make().to_dict())
    assert "demo.twb" in md and "red" in md.lower()
    assert "set actions are not supported" in md and "action_unsupported" in md
    assert md.index("action_unsupported") < md.index("zone_web")  # red before amber


def test_html_escapes_and_has_table():
    html = render_html(make().to_dict())
    assert "<table" in html and "&lt;b&gt;kept&lt;/b&gt;" in html and "<b>kept</b>" not in html
