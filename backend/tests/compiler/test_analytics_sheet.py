# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Trend lines, forecast and Pages through compile_sheet (Sheet Spec v0.2.2: sheet.trendLines / forecast / pages / page)."""
import datetime as dt

import duckdb
import numpy as np
import pytest

from chartlane.compiler.sheet import compile_sheet
from chartlane.data.engine import DuckDBEngine

from .test_sheet import field_index, measure, pill, sheet, workbook


def scatter(trend=None, color=None, rows_extra=None, **kw):
    spec = sheet(columns=[measure("Sales")], rows=list(rows_extra or []) + [measure("Profit")], color=color)
    spec["marks"]["detail"] = [pill("Order ID")]
    if trend is not None:
        spec["trendLines"] = [trend]
    spec.update(kw)
    return spec


def points(result):
    x, y = field_index(result, "Sales"), field_index(result, "Profit")
    return [(r[x], r[y]) for r in result["rows"] if r[x] is not None and r[y] is not None]


# ---- trend lines ---------------------------------------------------------------------------------------------------------------
def test_linear_trend_matches_polyfit(engine):
    res = compile_sheet(workbook(), scatter({"id": "t1", "model": "linear", "confidence": True}), engine=engine)
    xs, ys = zip(*points(res))
    slope, intercept = np.polyfit(xs, ys, 1)
    (line,) = res["trendLines"]
    assert line["id"] == "t1" and line["model"] == "linear" and line["observations"] == len(xs) and line["color"] is None
    assert line["coefficients"] == pytest.approx([intercept, slope], rel=1e-9)
    assert 0 < line["r2"] <= 1 and 0 <= line["pValue"] <= 1 and line["sse"] > 0
    assert line["fit"]["rmse"] > 0
    pts = line["points"]
    assert len(pts) >= 20 and pts[0]["x"] == pytest.approx(min(xs)) and pts[-1]["x"] == pytest.approx(max(xs))
    assert all(p["lower"] <= p["y"] <= p["upper"] for p in pts)
    assert pts[0]["y"] == pytest.approx(intercept + slope * min(xs))


def test_no_confidence_means_bands_equal_the_line(engine):
    res = compile_sheet(workbook(), scatter({"id": "t", "model": "poly", "degree": 2, "confidence": False}), engine=engine)
    pts = res["trendLines"][0]["points"]
    assert all("lower" not in p and "upper" not in p for p in pts)          # bands only when confidence is true
    assert len(res["trendLines"][0]["coefficients"]) == 3


def test_force_zero_intercept_and_power_and_log(engine):
    res = compile_sheet(workbook(), scatter({"id": "t", "model": "linear", "confidence": False, "forceZero": True}), engine=engine)
    assert res["trendLines"][0]["coefficients"][0] == 0.0
    log = compile_sheet(workbook(), scatter({"id": "t", "model": "log", "confidence": False}), engine=engine)
    assert len(log["trendLines"]) == 1 and log["trendLines"][0]["model"] == "log"
    for model in ("exp", "power"):             # Profit has negative values: no line (ln of a non-positive y), and no error
        r = compile_sheet(workbook(), scatter({"id": "t", "model": model, "confidence": False}), engine=engine)
        assert r["trendLines"] == []


def test_one_line_per_colour_and_per_pane(engine):
    colored = compile_sheet(workbook(), scatter({"id": "t", "model": "linear", "confidence": False, "perColor": True}, color=pill("Category")), engine=engine)
    assert {l["color"] for l in colored["trendLines"]} == {"Furniture", "Office", "Technology"}
    single = compile_sheet(workbook(), scatter({"id": "t", "model": "linear", "confidence": False, "perColor": False}, color=pill("Category")), engine=engine)
    assert len(single["trendLines"]) == 1 and single["trendLines"][0]["color"] is None
    panes = compile_sheet(workbook(), scatter({"id": "t", "model": "linear", "confidence": False}, rows_extra=[pill("Region")]), engine=engine)
    # North has only two complete points (Hal's sales are NULL): too few for a line, so three panes get one
    assert {l["pane"]["Region"] for l in panes["trendLines"]} == {"East", "West", "South"}


def test_too_few_points_gives_no_line_not_an_error(engine):
    spec = scatter({"id": "t", "model": "poly", "degree": 8, "confidence": False})
    res = compile_sheet(workbook(), spec, engine=engine)           # 11 points, 9 coefficients: fits; a pane with 3 points is skipped
    assert res["trendLines"]
    panes = compile_sheet(workbook(), scatter({"id": "t", "model": "poly", "degree": 8, "confidence": False}, rows_extra=[pill("Region")]), engine=engine)
    assert panes["trendLines"] == []


def test_sheet_without_trend_lines_has_no_key(engine):
    assert "trendLines" not in compile_sheet(workbook(), scatter(), engine=engine)


# ---- forecast ------------------------------------------------------------------------------------------------------------------------
def monthly_engine(values):
    con = duckdb.connect()
    con.execute('CREATE TABLE sales("Order ID" INTEGER, Region VARCHAR, Category VARCHAR, Segment VARCHAR, "Order Date" DATE, '
                'Sales DOUBLE, Profit DOUBLE, Quantity INTEGER, Customer VARCHAR)')
    start = dt.date(2020, 1, 1)
    for i, v in enumerate(values):
        month = start.year * 12 + start.month - 1 + i
        con.execute("INSERT INTO sales VALUES (?, 'East', 'Furniture', 'Consumer', ?, ?, 0, 1, 'X')", [i, dt.date(month // 12, month % 12 + 1, 15), float(v)])
    return DuckDBEngine(con, '"sales"')


def series(n=48):
    t = np.arange(n)
    return 100 + 2.0 * t + 10.0 * np.sin(2 * np.pi * t / 12) + np.random.default_rng(3).normal(0, 1.0, n)


def monthly_sheet(**forecast):
    spec = sheet(columns=[pill("Order Date", discrete=False, date={"part": "month", "mode": "trunc"})], rows=[measure("Sales")])
    spec["forecast"] = forecast
    return spec


def test_forecast_rows_follow_the_last_period():
    from chartlane.compiler.forecast_ets import forecast as ets
    y = series()
    res = compile_sheet(workbook(), monthly_sheet(periods=6, confidence=95), engine=monthly_engine(y))
    (fc,) = res["forecast"]
    assert [r["x"][:10] for r in fc["rows"]] == ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01", "2024-06-01"]
    assert fc["periods"] == 6 and fc["color"] is None and fc["quality"] in ("good", "ok", "poor") and fc["model"]
    assert fc["measures"] == ["SUM(Sales)"]
    assert all(r["lower"] < r["value"] < r["upper"] for r in fc["rows"])
    expected = ets(list(y), 6, season_length=12, interval=0.95)
    assert [r["value"] for r in fc["rows"]] == pytest.approx(expected["forecast"], rel=1e-6)
    assert len(res["rows"]) == 48                                   # real rows are untouched, estimates live under `forecast`


def test_forecast_model_options_and_confidence_levels():
    engine = monthly_engine(series())
    base = compile_sheet(workbook(), monthly_sheet(periods=4, model="auto", confidence=90), engine=engine)["forecast"][0]
    wide = compile_sheet(workbook(), monthly_sheet(periods=4, model="auto", confidence=99), engine=engine)["forecast"][0]
    assert all((w["upper"] - w["lower"]) > (b["upper"] - b["lower"]) for w, b in zip(wide["rows"], base["rows"]))
    flat = compile_sheet(workbook(), monthly_sheet(periods=4, model="none", confidence=95), engine=engine)["forecast"][0]
    assert max(r["value"] for r in flat["rows"]) - min(r["value"] for r in flat["rows"]) < 1e-6    # level only: a flat forecast
    add = compile_sheet(workbook(), monthly_sheet(periods=4, model="additive", confidence=95), engine=engine)["forecast"][0]
    assert add["rows"][-1]["value"] > flat["rows"][-1]["value"] - 50


def test_forecast_ignore_last_and_per_colour():
    engine = monthly_engine(series())
    rows = compile_sheet(workbook(), monthly_sheet(periods=3, ignoreLast=2), engine=engine)["forecast"][0]["rows"]
    assert rows[0]["x"][:10] == "2023-11-01"                        # forecasting resumes after the 46th month
    spec = monthly_sheet(periods=3, perColor=True)
    spec["marks"]["color"] = pill("Region")
    per = compile_sheet(workbook(), spec, engine=engine)["forecast"]
    assert len(per) == 1 and per[0]["color"] == "East"              # the synthetic table has one region


def test_forecast_needs_a_date_axis_and_enough_data():
    with pytest.raises(ValueError, match="date"):
        compile_sheet(workbook(), dict(scatter(), forecast={"periods": 3}), engine=monthly_engine(series()))
    short = compile_sheet(workbook(), monthly_sheet(periods=3), engine=monthly_engine(series(3)))
    assert short["forecast"] == [] and short["warnings"]


# ---- Pages: one result, a `pages` column on every row, `pages: {field, values}` (the client filters and animates) -----------------------
def pages_sheet(**kw):
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales")])
    spec["pages"] = pill("Category")
    spec.update(kw)
    return spec


def test_pages_column_on_every_row_and_ordered_values(engine):
    res = compile_sheet(workbook(), pages_sheet(), engine=engine)
    assert res["pages"] == {"field": "Category", "values": ["Furniture", "Office", "Technology"]}
    idx = [i for i, c in enumerate(res["columns"]) if c["shelf"] == "pages"]
    assert len(idx) == 1 and res["columns"][idx[0]]["field"] == "Category" and res["columns"][idx[0]]["role"] == "dimension"
    region, sales, page = field_index(res, "Region"), field_index(res, "Sales"), idx[0]
    by = {(r[page], r[region]): r[sales] for r in res["rows"]}
    assert by[("Office", "South")] == 80.0 and by[("Furniture", "East")] == 300.0 and by[("Technology", "West")] == 400.0
    assert len(res["rows"]) == 11                                   # one row per (page, region) that has data


def test_pages_values_follow_the_filters_and_a_view_without_pages_has_no_key(engine):
    flt = {"kind": "categorical", "field": pill("Region"), "values": ["East"], "exclude": False}
    res = compile_sheet(workbook(), pages_sheet(filters=[flt]), engine=engine)
    assert res["pages"]["values"] == ["Furniture", "Technology"]
    plain = compile_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert "pages" not in plain and all(c["shelf"] != "pages" for c in plain["columns"])


# ---- Pages as a model factor: one trend line / forecast per page value --------------------------------------------------------------
def test_trend_lines_per_page(engine):
    spec = scatter({"id": "t", "model": "linear", "confidence": False})
    spec["pages"] = pill("Category")
    res = compile_sheet(workbook(), spec, engine=engine)
    assert {l["page"] for l in res["trendLines"]} == {"Furniture", "Office", "Technology"}
    page_idx = next(i for i, c in enumerate(res["columns"]) if c["shelf"] == "pages")
    x, y = field_index(res, "Sales"), field_index(res, "Profit")
    pts = [(r[x], r[y]) for r in res["rows"] if r[page_idx] == "Technology" and r[x] is not None and r[y] is not None]
    line = next(l for l in res["trendLines"] if l["page"] == "Technology")
    slope, intercept = np.polyfit(*zip(*pts), 1)
    assert line["coefficients"] == pytest.approx([intercept, slope], rel=1e-9) and line["observations"] == len(pts)
    plain = compile_sheet(workbook(), scatter({"id": "t", "model": "linear", "confidence": False}), engine=engine)
    assert plain["trendLines"][0]["page"] is None


def test_forecast_per_page():
    con_engine = monthly_engine(series())
    spec = monthly_sheet(periods=3)
    spec["pages"] = pill("Region")
    res = compile_sheet(workbook(), spec, engine=con_engine)
    assert [f["page"] for f in res["forecast"]] == ["East"] and len(res["forecast"][0]["rows"]) == 3


# ---- ix-forecast-1: forecast on the exact Month / Year axis (MONTHYEAR(Order Date)) ------------------------------------------------------------------
def test_forecast_on_month_year_axis_and_date_parts_still_rejected():
    y = series()
    spec = sheet(columns=[pill("Order Date", discrete=False, date={"part": "monthyear", "mode": "trunc"})], rows=[measure("Sales")])
    spec["forecast"] = {"periods": 4, "confidence": 95}
    res = compile_sheet(workbook(), spec, engine=monthly_engine(y))
    assert len(res["rows"]) == 48
    (fc,) = res["forecast"]
    assert [r["x"][:10] for r in fc["rows"]] == ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"]
    assert all(r["lower"] < r["value"] < r["upper"] for r in fc["rows"])
    part = sheet(columns=[pill("Order Date", discrete=False, date={"part": "month", "mode": "part"})], rows=[measure("Sales")])
    part["forecast"] = {"periods": 4}
    with pytest.raises(ValueError, match="date"):
        compile_sheet(workbook(), part, engine=monthly_engine(y))


# ---- ix-forecast-3: "Forecast length: Automatic" (no length) ---------------------------------------------------------------------------------------
def test_automatic_forecast_length_is_about_a_season_and_shorter_for_short_series():
    spec = monthly_sheet()                                          # no `periods`
    res = compile_sheet(workbook(), spec, engine=monthly_engine(series(36)))
    (fc,) = res["forecast"]
    assert fc["periods"] == 12 and len(fc["rows"]) == 12 and all(r["lower"] < r["value"] < r["upper"] for r in fc["rows"])
    for none_like in (0, None, "auto"):
        r2 = compile_sheet(workbook(), monthly_sheet(periods=none_like), engine=monthly_engine(series(36)))
        assert len(r2["forecast"][0]["rows"]) == 12
    short = compile_sheet(workbook(), monthly_sheet(), engine=monthly_engine(series(6)))["forecast"]
    assert short and 1 <= len(short[0]["rows"]) <= 2
    exact = compile_sheet(workbook(), monthly_sheet(periods=6), engine=monthly_engine(series(36)))["forecast"][0]
    assert len(exact["rows"]) == 6                                  # an explicit length is unchanged
