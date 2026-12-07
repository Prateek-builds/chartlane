# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import build_context
from chartlane.importer.worksheet import parse_worksheet
from .conftest import codes, corpus_root, new_report, sheet_el

FLAG = "retail_exasol.twb"


def P(field, agg="NONE", discrete=True, date=None, tc=None):
    return {"field": field, "agg": agg, "discrete": discrete, "date": date, "tableCalc": tc, "alias": None}


def ws(sheet, file=FLAG):
    root = corpus_root(file)
    rep = new_report(file)
    return parse_worksheet(sheet_el(root, sheet), build_context(root), rep), rep


def test_bar_with_filters_sort_reference_line_format():
    s, rep = ws("Sales by Category")
    assert s["datasource"] == "ds_orders_sales" and s["title"] == "Sales by Category"
    assert s["rows"] == [P("Category")] and s["columns"] == [P("Sales", "SUM", False)]
    m = s["marks"]
    assert m["type"] == "bar" and m["color"] == P("Profit", "SUM", False)
    assert m["label"] == [P("Sales", "SUM", False)] and m["tooltip"] == [P("Profit", "SUM", False)]
    assert m["size"] is None and m["detail"] == []
    assert [f["kind"] for f in s["filters"]] == ["categorical", "range"]
    assert s["filters"][0]["show"] is True and s["filters"][1]["show"] is False  # filter card only on Region
    assert s["sort"] == [{"field": "Category", "by": "field", "pill": P("Sales", "SUM", False), "direction": "desc"}]
    assert s["referenceLines"] == [{"id": "refline0", "axis": "columns", "kind": "line", "scope": "pane",
                                    "formula": "AVERAGE", "field": P("Sales", "SUM", False), "constant": None, "label": "value"}]
    assert s["format"]["Sales"] == {"tableau": 'c"$"#,##0', "number": "currency", "decimals": 0}
    assert s["dualAxis"] is False and not s.get("unsupported")
    assert ("worksheet", "Sales by Category") in {(e["kind"], e["name"]) for e in rep.entries}
    assert ("refline", "Sales by Category/refline0") in {(e["kind"], e["name"]) for e in rep.entries}
    assert {("filter", "Sales by Category/Region"), ("filter", "Sales by Category/Sales")} <= {(e["kind"], e["name"]) for e in rep.entries}


def test_line_with_date_trunc_context_and_color():
    s, _ = ws("Monthly Trend")
    assert s["marks"]["type"] == "line" and s["marks"]["color"] == P("Segment")
    assert s["columns"] == [P("Order Date", "NONE", False, {"part": "month", "mode": "trunc"})]
    assert [f["kind"] for f in s["filters"]] == ["relative_date", "categorical"] and s["filters"][1]["context"] is True


def test_crosstab_measure_names_values_and_totals():
    s, _ = ws("Crosstab")
    assert s["rows"] == [P("Category"), P("Sub-Category")] and s["columns"] == [P(":Measure Names")]
    assert s["marks"]["label"] == [P(":Measure Values", "NONE", False)]
    assert s["measureValues"] == [P("Sales", "SUM", False), P("Profit", "SUM", False), P("Profit Ratio", "NONE", False)]
    assert s["filters"] == []
    assert s["totals"] == {"grandRow": True, "grandColumn": True, "subtotals": True}


def test_top_customers_parameter_card_and_table_calc_label():
    s, _ = ws("Top Customers")
    assert s["filters"][0]["kind"] == "top" and s["parametersShown"] == ["Top N"]
    assert s["marks"]["label"] == [P("Sales", "SUM", False, None, {"type": "percent_of_total", "agg": "SUM", "computeUsing": "table_down"})]
    assert s["totals"] == {"grandRow": False, "grandColumn": False, "subtotals": False}


def test_running_total_area_with_table_calcs():
    s, _ = ws("Running Total")
    assert s["marks"]["type"] == "area" and len(s["rows"]) == 2
    assert s["rows"][0]["tableCalc"] == {"computeUsing": "fields", "fields": ["Order Date"]}
    assert s["rows"][1]["tableCalc"]["type"] == "running_total"


def test_dual_axis_uses_marks_cards_and_is_green():
    s, rep = ws("Dual Axis")
    assert s["dualAxis"] is True and s["marks"]["type"] == "bar" and len(s["rows"]) == 2
    assert s["marksCards"] == {"Sales": {"type": "bar"}, "Profit": {"type": "line"}}
    assert not codes(rep, "amber") and not codes(rep, "red")


def test_unmapped_style_formats_are_reported_amber():
    s, rep = ws("Crosstab")
    assert "style_unmapped" in codes(rep, "amber", "worksheet")
    msg = [e["message"] for e in rep.entries if e["code"] == "style_unmapped"][0]
    assert "cell:font-size" in msg and "cell:background-color" in msg
    s, rep = ws("Sales by Category")
    assert "style_unmapped" not in codes(rep)


def test_groups_bins_sets_square_marks():
    s, _ = ws("Groups and Bins")
    assert s["marks"]["type"] == "square" and s["marks"]["color"]["field"] == "Key Regions"
    assert s["marks"]["size"] == P("Customer Name", "COUNTD", False)
    assert s["columns"] == [P("Sales (bin)", "NONE", True), P("Order ID", "COUNT", False)]


def test_pie_mark_and_angle():
    s, _ = ws("Orders by Status", "mysql_orders.twb")
    assert s["marks"]["type"] == "pie" and s["marks"]["angle"] == P("amount", "SUM", False)
    assert s["marks"]["color"] == P("status") and s["columns"] == [P("created_at", "NONE", True, {"part": "quarter", "mode": "part"})]
    assert s["rows"] == []


def test_blend_sheet_is_red_and_keeps_first_datasource():
    s, rep = ws("Amount vs Target (blend)", "relationships_blend.twb")
    assert s["datasource"] == "ds_orders_returns" and s["unsupported"] == [] and s["blend"]["primary"] == "ds_orders_returns"
    assert "blend_links_default" in codes(rep, "amber") and not codes(rep, "red")


def test_unsupported_marks_trend_forecast():
    s, rep = ws("City Map", "unsupported_features.twb")
    assert s["marks"]["type"] == "map" and "mark_unsupported" in s["unsupported"]
    s, rep = ws("Trend and Forecast", "unsupported_features.twb")
    assert set(s["unsupported"]) >= {"mark_unsupported", "topn_expression", "trend_line_not_supported", "forecast_not_supported"}
    assert "relative_date_window" not in s["unsupported"] and s["filters"][0]["relative"]["next"] == 6
    assert s["trendLines"][0]["model"] == "linear" and s["forecast"] == {"periods": 6}
    assert {"mark_unsupported", "trend_line_not_supported", "forecast_not_supported"} <= set(codes(rep, "red"))
