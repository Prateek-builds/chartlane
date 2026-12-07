# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-9: grouped, actionable report summary and the list of constructs that need a real sample."""
from chartlane.importer.report import Report, render_html, render_markdown


def make():
    r = Report("a.twb", "twb")
    r.add("worksheet", "S1", "amber", "style_unmapped", "Style settings not imported yet: cell:font-size, cell:background-color")
    r.add("worksheet", "S2", "amber", "style_unmapped", "Style settings not imported yet: cell:font-size, mark:mark-color")
    r.add("datasource", "Warehouse", "red", "connection_unsupported", "connection class sqlserver is not supported in phase one")
    r.add("datasource", "Orders", "amber", "extract_no_origin", "static extract")
    r.add("datasource", "Orders", "green", "initial_sql_placeholders", "kept")
    r.ensure("worksheet", "S3")
    return r.to_dict()


def test_summary_groups_by_code_red_first_with_counts_and_actions():
    d = make()
    assert [(s["code"], s["status"], s["count"]) for s in d["summary"]] == [
        ("connection_unsupported", "red", 1), ("style_unmapped", "amber", 2), ("extract_no_origin", "amber", 1)]
    assert all(s["action"] and isinstance(s["action"], str) for s in d["summary"])
    by = {s["code"]: s for s in d["summary"]}
    assert "move the data" in by["connection_unsupported"]["action"].lower()
    assert "sample" in by["style_unmapped"]["action"].lower() or "needs" in by["style_unmapped"]["action"].lower()
    assert "live" in by["extract_no_origin"]["action"].lower()
    assert by["style_unmapped"]["entries"] == ["worksheet S1", "worksheet S2"]


def test_unknown_codes_still_get_a_generic_action():
    r = Report("a.twb", "twb")
    r.add("calc", "x", "amber", "some_new_code", "msg")
    s = r.to_dict()["summary"][0]
    assert s["code"] == "some_new_code" and s["action"]


def test_needs_real_sample_lists_the_unmapped_style_attributes():
    assert make()["needsRealSample"] == ["cell:background-color", "cell:font-size", "mark:mark-color"]
    assert Report("a.twb", "twb").to_dict()["needsRealSample"] == [] and Report("a.twb", "twb").to_dict()["summary"] == []


def test_markdown_and_html_show_the_summary():
    d = make()
    md = render_markdown(d)
    assert "## Summary" in md and "connection_unsupported" in md and "x2" in md.replace(" ", "") or "2 ×" in md or "(2)" in md
    assert "Needs a real sample" in md and "cell:font-size" in md
    html = render_html(d)
    assert "Summary" in html and "cell:font-size" in html
