# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import build_context
from chartlane.importer.pills import collect_instances
from chartlane.importer.sheetextras import parse_marks_cards, parse_trend_forecast
from .conftest import corpus_root, new_report, sheet_el


def run(fn, sheet, file):
    root = corpus_root(file)
    ws = sheet_el(root, sheet)
    return fn(ws.find("table"), build_context(root), collect_instances(ws), new_report(file), sheet)


def test_marks_cards_one_per_dual_axis_pane():
    assert run(parse_marks_cards, "Dual Axis", "retail_exasol.twb") == {"Sales": {"type": "bar"}, "Profit": {"type": "line"}}


def test_single_pane_has_no_marks_cards():
    assert run(parse_marks_cards, "Sales by Category", "retail_exasol.twb") == {}


def test_trend_line_and_forecast():
    trend, forecast = run(parse_trend_forecast, "Trend and Forecast", "unsupported_features.twb")
    assert trend == [{"model": "linear", "field": {"field": "amt", "agg": "SUM", "discrete": False, "date": None,
                                                    "tableCalc": None, "alias": None}}]
    assert forecast == {"periods": 6}
    assert run(parse_trend_forecast, "Sales by Category", "retail_exasol.twb") == ([], None)
