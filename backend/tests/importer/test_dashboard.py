# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import build_context
from chartlane.importer.dashboard import parse_actions, parse_dashboard
from .conftest import codes, corpus_root, dash_el, new_report

FLAG = "retail_exasol.twb"


def dash(name="Overview", file=FLAG):
    root = corpus_root(file)
    rep = new_report(file)
    return parse_dashboard(dash_el(root, name), build_context(root), rep), rep


def zones(d):
    return {z["id"]: z for z in d["zones"]}


def test_size_root_and_container_tree():
    d, _ = dash()
    assert d["size"] == {"mode": "fixed", "w": 1200, "h": 800} and d["root"] == "4"
    z = zones(d)
    assert z["4"]["type"] == "container" and z["4"]["children"] == ["5", "15", "16", "17", "18"]
    assert z["5"]["direction"] == "vertical" and z["5"]["children"] == ["14", "6", "9"]
    assert z["6"]["direction"] == "horizontal" and z["6"]["children"] == ["7", "8"]
    assert z["19"]["children"] == ["11", "12", "13"]


def test_zone_types_and_pixel_geometry():
    d, rep = dash()
    z = zones(d)
    assert z["7"] == {"id": "7", "type": "sheet", "sheet": "Sales by Category", "x": 12, "y": 72, "w": 588, "h": 360, "floating": False}
    assert (z["11"]["type"], z["11"]["field"], z["11"]["sheet"]) == ("filter", "Region", "Sales by Category")
    assert (z["12"]["type"], z["12"]["field"]) == ("parameter", "Top N")
    assert (z["13"]["type"], z["13"]["sheet"], z["13"]["field"]) == ("legend", "Sales by Category", "Profit")
    assert z["14"]["type"] == "text" and z["14"]["text"] == "Sales overview (synthetic)"
    assert z["15"]["type"] == "image" and z["15"]["src"] == "Image/logo.png" and z["15"]["floating"] is True
    assert z["16"]["type"] == "web" and z["16"]["url"] == "https://example.test/help" and z["16"]["floating"] is True
    assert z["17"]["type"] == "sheet" and z["17"]["sheet"] == "Crosstab" and z["17"]["floating"] is True
    assert z["18"]["type"] == "blank"
    assert z["7"]["floating"] is False and z["5"]["floating"] is False
    assert not codes(rep, "amber") and not codes(rep, "red")  # web zones are plain v0.2 zones now
    names = {e["name"] for e in rep.entries if e["kind"] == "zone"}
    assert names == {"Overview/%s" % i for i in ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19"]} | \
        {"Overview/Phone/30", "Overview/Phone/31", "Overview/Phone/7", "Overview/Phone/10"}


def test_device_layout():
    d, rep = dash()
    assert [x["device"] for x in d["deviceLayouts"]] == ["phone"] and "devices" not in d
    ph = d["deviceLayouts"][0]
    assert [z["id"] for z in ph["zones"]] == ["30", "31", "7", "10"] and ph["root"] == "30"
    assert ph["size"]["mode"] == "automatic" and ph["size"]["h"] == 700
    assert ("device", "Overview/Phone") in {(e["kind"], e["name"]) for e in rep.entries}
    assert ("dashboard", "Overview") in {(e["kind"], e["name"]) for e in rep.entries}


def test_automatic_size_and_image_dashboard():
    d, _ = dash("Sales Dash", "extract_sales.twb")
    assert d["size"]["mode"] == "automatic"
    assert zones(d)["4"]["type"] == "image" and zones(d)["3"]["sheet"] == "Sales by Region"


def test_actions():
    root = corpus_root(FLAG)
    rep = new_report()
    acts = parse_actions(root, build_context(root), rep)
    assert acts[0] == {"name": "Filter: category to others", "type": "filter", "source": ["Sales by Category"],
                       "targets": ["Monthly Trend", "Crosstab"], "on": "select", "fields": [], "clear": "show_all", "url": ""}
    assert acts[1] == {"name": "Highlight region", "type": "highlight", "source": ["Monthly Trend"],
                       "targets": ["Sales by Category", "Top Customers", "Crosstab"], "on": "hover", "fields": ["Segment"],
                       "clear": "keep", "url": ""}
    assert acts[2]["type"] == "url" and acts[2]["on"] == "menu" and acts[2]["source"] == ["Top Customers"]
    assert acts[2]["url"] == "https://example.test/customer?name=<Customer Name>" and acts[2]["targets"] == []
    assert {e["name"] for e in rep.entries if e["kind"] == "action"} == {a["name"] for a in acts}
    assert not codes(rep, "amber") and not codes(rep, "red")


def test_unsupported_dashboard_pieces_are_red_and_kept():
    root = corpus_root("unsupported_features.twb")
    rep = new_report()
    ctx = build_context(root)
    d = parse_dashboard(dash_el(root, "Odd Dashboard"), ctx, rep)
    assert d["size"] == {"mode": "range", "minW": 800, "minH": 600, "maxW": 1400, "maxH": 1000}
    assert "size_range" not in codes(rep)
    z = zones(d)
    assert z["3"]["type"] == "button" and "button_target_unmapped" in codes(rep, "amber")
    assert z["5"]["type"] == "unsupported" and z["5"]["raw"] == "unknown-widget" and codes(rep, "red") == ["zone_unsupported"]
    acts = parse_actions(root, ctx, rep)
    assert [a["type"] for a in acts] == ["parameter", "goto_sheet"]
    assert acts[0]["param"] == "Parameter 1" and acts[0]["raw"] == "tsc:set-parameter" and acts[0]["source"] == ["City Map"]
    assert acts[1]["name"] == "Go to sheet" and acts[1]["targets"] == ["Trend and Forecast"] and acts[1]["targetMode"] == "tab"
    assert codes(rep, "red").count("action_unsupported") == 1
