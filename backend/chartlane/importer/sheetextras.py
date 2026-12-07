# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Dual-axis mark cards, trend lines, and forecasts for worksheet import."""

from typing import Any, Dict, List, Optional, Tuple

from .pills import make_pill
from .shelves import parse_shelf


_MARK_TYPES = {
    "Bar": "bar",
    "Line": "line",
    "Area": "area",
    "Circle": "circle",
    "Square": "square",
    "Shape": "shape",
    "Text": "text",
    "Pie": "pie",
    "GanttBar": "gantt",
    "Automatic": "automatic",
}

_TREND_MODELS = {
    "linear": "linear",
    "logarithmic": "log",
    "log": "log",
    "exponential": "exp",
    "exp": "exp",
    "polynomial": "poly",
    "poly": "poly",
    "power": "power",
}


def _column_pill(
    expression: Optional[str],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    refs = parse_shelf(expression or "")
    if not refs:
        report.add(
            "worksheet", where, "red", code="unknown_derivation",
            message="Cannot resolve column reference {!r}".format(expression or ""),
        )
        return None
    return make_pill(refs[0], ctx, instances, report, where)


def parse_marks_cards(
    table: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Dict[str, Dict[str, str]]:
    """Return one mark card per axis-bearing pane of a dual-axis sheet."""
    if table is None:
        return {}

    panes = []
    for pane in table.findall("panes/pane"):
        if pane.get("id") is None:
            continue
        axis = pane.get("y-axis-name") or pane.get("x-axis-name")
        if axis:
            panes.append((pane, axis))
    if len(panes) < 2:
        return {}

    cards: Dict[str, Dict[str, str]] = {}
    for pane, axis in panes:
        pill = _column_pill(axis, ctx, instances, report, where)
        if pill is None:
            continue
        mark = pane.find("mark")
        mark_class = mark.get("class") if mark is not None else None
        cards[pill["field"]] = {
            "type": _MARK_TYPES.get(mark_class or "Automatic", "automatic"),
        }
    return cards


def parse_trend_forecast(
    table: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Tuple[List[Dict[str, Any]], Optional[Dict[str, int]]]:
    """Retain trend-line and forecast data while reporting both as unsupported."""
    trend_lines: List[Dict[str, Any]] = []
    forecast: Optional[Dict[str, int]] = None
    if table is None:
        return trend_lines, forecast

    for element in table.iter("trend-line"):
        raw_model = (element.get("class") or "linear").strip().lower()
        model = _TREND_MODELS.get(raw_model, raw_model)
        report.add(
            "worksheet", where, "red", code="trend_line_not_supported",
            message="Trend lines are not supported yet; the model and field are retained",
        )
        pill = _column_pill(element.get("column"), ctx, instances, report, where)
        if pill is not None:
            trend_lines.append({"model": model, "field": pill})

    for element in table.iter("forecast"):
        report.add(
            "worksheet", where, "red", code="forecast_not_supported",
            message="Forecasts are not supported yet; the period count is retained",
        )
        raw_periods = element.get("periods")
        try:
            periods = int(raw_periods) if raw_periods is not None else None
        except (TypeError, ValueError):
            periods = None
        if periods is not None:
            forecast = {"periods": periods}

    return trend_lines, forecast
