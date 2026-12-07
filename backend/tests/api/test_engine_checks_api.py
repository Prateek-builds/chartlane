# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Engine checks end to end through POST /api/query on the real demo data (FL-30, FL-31, DT-34), against plain SQL oracles."""
import datetime as dt

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.api.query import router
from chartlane.data import store

DS = "ds_sample_sales"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    store.reset()
    app = FastAPI()
    app.include_router(router)
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        store.reset()


def sql(query):
    engine = store.get_engine(DS)
    _, rows = engine.execute(query.replace("{T}", engine.relation))
    return rows


def dim(name, **extra):
    return dict({"field": name, "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}, **extra)


def measure(name, agg="SUM"):
    return {"field": name, "agg": agg, "discrete": False, "date": None, "tableCalc": None, "alias": None}


def workbook(calcs=(), fields=None):
    datasource = {"id": DS, "name": "Sample Sales"}
    if fields:
        datasource["fields"] = fields
    return {"datasources": [datasource], "calcs": [dict(c, datasource=DS) for c in calcs], "parameters": []}


def sheet(columns, rows, filters=()):
    return {"datasource": DS, "columns": columns, "rows": rows,
            "marks": {"type": "text", "color": None, "size": None, "shape": None, "angle": None, "label": [], "detail": [], "tooltip": []},
            "filters": list(filters), "measureValues": [], "sort": [],
            "totals": {"grandRow": False, "grandColumn": False, "subtotals": False}}


def query(client, workbook_, sheet_):
    response = client.post("/api/query", json={"workbook": workbook_, "sheet": sheet_})
    assert response.status_code == 200, response.text
    return response.json()


def column(result, name):
    return next(i for i, c in enumerate(result["columns"]) if c["name"] == name)


def pairs(result, key, value):
    k, v = column(result, key), column(result, value)
    return {row[k]: row[v] for row in result["rows"]}


TOP3 = {"field": dim("Sub-Category"), "kind": "top",
        "top": {"by": measure("Sales"), "direction": "top", "n": 3}}


def categorical(field, values, context=False):
    return {"field": dim(field), "kind": "categorical", "values": values, "exclude": False, "context": context}


# ---- FL-30: Top N is computed after the context filter -------------------------------------------------------------
def test_top_n_is_computed_over_the_rows_left_by_the_context_filter(client):
    view = sheet([dim("Sub-Category")], [measure("Sales")], [categorical("Region", ["East", "West"], context=True), TOP3])
    got = pairs(query(client, workbook(), view), "Sub-Category", "SUM(Sales)")
    expected = dict(sql('SELECT "Sub-Category", SUM(Sales) FROM {T} WHERE Region IN (\'East\', \'West\') '
                        'GROUP BY 1 ORDER BY 2 DESC LIMIT 3'))
    assert got == {k: pytest.approx(v) for k, v in expected.items()}


def test_the_same_filter_as_a_plain_dimension_filter_ranks_over_all_rows(client):
    """Top 1 over everything is Copiers but over the South rows it is Computers: only the context filter changes the ranking."""
    top1 = dict(TOP3, top={"by": measure("Sales"), "direction": "top", "n": 1})
    plain = sheet([dim("Sub-Category")], [measure("Sales")], [categorical("Region", ["South"]), top1])
    context = sheet([dim("Sub-Category")], [measure("Sales")], [categorical("Region", ["South"], context=True), top1])
    plain_members = set(pairs(query(client, workbook(), plain), "Sub-Category", "SUM(Sales)"))
    context_members = set(pairs(query(client, workbook(), context), "Sub-Category", "SUM(Sales)"))
    overall = {r[0] for r in sql('SELECT "Sub-Category" FROM {T} GROUP BY 1 ORDER BY SUM(Sales) DESC LIMIT 1')}
    in_south = {r[0] for r in sql('SELECT "Sub-Category" FROM {T} WHERE Region = \'South\' GROUP BY 1 ORDER BY SUM(Sales) DESC LIMIT 1')}
    assert overall != in_south                           # the data really distinguishes the two orders
    assert plain_members <= overall                      # top of everything, then only its South rows (possibly none)
    assert context_members == in_south


def test_context_filter_on_the_ranked_field_itself_and_a_bottom_n(client):
    bottom = dict(TOP3, top={"by": measure("Sales"), "direction": "bottom", "n": 2})
    view = sheet([dim("Sub-Category")], [measure("Sales")], [categorical("Category", ["Furniture", "Technology"], context=True), bottom])
    got = pairs(query(client, workbook(), view), "Sub-Category", "SUM(Sales)")
    expected = dict(sql('SELECT "Sub-Category", SUM(Sales) FROM {T} WHERE Category IN (\'Furniture\', \'Technology\') '
                        'GROUP BY 1 ORDER BY 2 ASC LIMIT 2'))
    assert got == {k: pytest.approx(v) for k, v in expected.items()}


# ---- FL-31: FIXED ignores dimension filters but obeys context filters ---------------------------------------------
FIXED = [{"name": "Region Total", "formula": "{FIXED [Region] : SUM([Sales])}"}]


def fixed_view(filter_):
    return sheet([dim("Region")], [measure("Sales"), measure("Region Total", "MAX")], [filter_])


def test_fixed_ignores_a_dimension_filter(client):
    result = query(client, workbook(FIXED), fixed_view(categorical("Category", ["Furniture"])))
    visible = pairs(result, "Region", "SUM(Sales)")
    fixed = pairs(result, "Region", "MAX(Region Total)")
    assert visible == {k: pytest.approx(v) for k, v in sql("SELECT Region, SUM(Sales) FROM {T} WHERE Category = 'Furniture' GROUP BY 1")}
    assert fixed == {k: pytest.approx(v) for k, v in sql("SELECT Region, SUM(Sales) FROM {T} GROUP BY 1")}
    assert all(fixed[r] > visible[r] for r in visible)       # the FIXED total is not the filtered one


def test_fixed_obeys_a_context_filter(client):
    result = query(client, workbook(FIXED), fixed_view(categorical("Category", ["Furniture"], context=True)))
    fixed = pairs(result, "Region", "MAX(Region Total)")
    visible = pairs(result, "Region", "SUM(Sales)")
    assert fixed == {k: pytest.approx(v) for k, v in sql("SELECT Region, SUM(Sales) FROM {T} WHERE Category = 'Furniture' GROUP BY 1")}
    assert fixed == {k: pytest.approx(v) for k, v in visible.items()}


def test_fixed_on_a_different_level_than_the_view_with_a_dimension_filter(client):
    calcs = [{"name": "Category Total", "formula": "{FIXED [Category] : SUM([Sales])}"}]
    view = sheet([dim("Region"), dim("Category")], [measure("Category Total", "MAX")], [categorical("Region", ["East"])])
    result = query(client, workbook(calcs), view)
    k, c, v = column(result, "Region"), column(result, "Category"), column(result, "MAX(Category Total)")
    assert {row[k] for row in result["rows"]} == {"East"}
    expected = dict(sql("SELECT Category, SUM(Sales) FROM {T} GROUP BY 1"))
    assert {row[c]: row[v] for row in result["rows"]} == {k_: pytest.approx(x) for k_, x in expected.items()}


# ---- DT-34: the field's fiscal year / week start, end to end -------------------------------------------------------
def date_pill(part, mode="part"):
    return dim("Order Date", date={"part": part, "mode": mode})


def test_fiscal_year_and_quarter_through_the_api_with_field_meta(client):
    wb = workbook(fields={"Order Date": {"fiscalYearStart": 4}})
    result = query(client, wb, sheet([date_pill("year"), date_pill("quarter")], [measure("Sales")]))
    y, q, v = (column(result, n) for n in ("YEAR(Order Date)", "QUARTER(Order Date)", "SUM(Sales)"))
    got = {(row[y], row[q]): row[v] for row in result["rows"]}
    expected = {(a, b): c for a, b, c in sql(
        "SELECT EXTRACT(year FROM \"Order Date\" - INTERVAL 3 MONTH), EXTRACT(quarter FROM \"Order Date\" - INTERVAL 3 MONTH), SUM(Sales) "
        "FROM {T} GROUP BY 1, 2")}
    assert got == {k: pytest.approx(x) for k, x in expected.items()}
    calendar = query(client, workbook(), sheet([date_pill("year"), date_pill("quarter")], [measure("Sales")]))
    assert {(r[y], r[q]) for r in calendar["rows"]} != set(got)        # the field meta changes the result


def test_fiscal_quarter_truncation_and_week_start_through_the_api(client):
    wb = workbook(fields={"Order Date": {"fiscalYearStart": 4, "weekStart": 0 + 1}})       # April; Monday (0 = Sunday)
    quarters = query(client, wb, sheet([date_pill("quarter", "trunc")], [measure("Sales")]))
    starts = {dt.date.fromisoformat(str(r[0])[:10]) for r in quarters["rows"]}
    assert starts and all(d.month in (1, 4, 7, 10) and d.day == 1 for d in starts)   # fiscal quarters start in Apr / Jul / Oct / Jan
    weeks = query(client, wb, sheet([date_pill("week", "trunc")], [measure("Sales")]))
    assert all(dt.date.fromisoformat(str(r[0])[:10]).weekday() == 0 for r in weeks["rows"])      # Monday weeks
    sunday = query(client, workbook(), sheet([date_pill("week", "trunc")], [measure("Sales")]))
    assert all(dt.date.fromisoformat(str(r[0])[:10]).weekday() == 6 for r in sunday["rows"])


def test_fiscal_year_in_a_calc_through_the_api(client):
    calcs = [{"name": "FY", "formula": "DATEPART('year', [Order Date])"}]
    wb = workbook(calcs, fields={"Order Date": {"fiscalYearStart": 10}})
    result = query(client, wb, sheet([dim("FY")], [measure("Sales")]))
    got = pairs(result, "FY", "SUM(Sales)")
    expected = dict(sql("SELECT EXTRACT(year FROM \"Order Date\" - INTERVAL 9 MONTH), SUM(Sales) FROM {T} GROUP BY 1"))      # October start
    assert got == {k: pytest.approx(v) for k, v in expected.items()}
