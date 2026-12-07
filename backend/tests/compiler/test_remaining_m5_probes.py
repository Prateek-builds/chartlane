# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reviewer's remaining M5 rows (rem-m5-*): API-level proofs run through compile_sheet on the shared 12-row sales table."""
import duckdb
import pytest

from chartlane.compiler.sheet import compile_sheet
from chartlane.identity import ViewerContext

from .test_sheet import calc, field_index, measure, pill, sheet, workbook


def table(result, *fields):
    idx = [field_index(result, f) for f in fields]
    return [tuple(row[i] for i in idx) for row in result["rows"]]


def d(result, key_field, value_field):
    k, v = field_index(result, key_field), field_index(result, value_field)
    return {row[k]: row[v] for row in result["rows"]}


# ---- F19 / F21: calc references, parameters, comments, escaping, qualifiers -----------------------------------------
def test_f19_calc_refers_to_calc_and_parameter(engine):
    wb = workbook(calcs=[calc("Double", "[Sales] * 2"), calc("Plus", "[Double] + [Parameters].[Bonus]")],
                  parameters=[{"name": "Bonus", "type": "integer", "value": 10}])
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Plus", agg="SUM")]), engine=engine)
    assert d(r, "Region", "Plus")["East"] == pytest.approx(600 * 2 + 30)
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Plus", agg="SUM")]), engine=engine,
                      parameter_values={"Bonus": 0})
    assert d(r, "Region", "Plus")["East"] == pytest.approx(1200)


def test_f21_comments_escaping_spaces_and_qualifiers(engine):
    wb = workbook(calcs=[
        calc("C1", "// leading comment\nSUM([Sales]) /* inline */ + 1 // trailing"),
        calc("A]B", "SUM([Sales])"),
        calc("Uses", "[A]]B] * 2"),
        calc("Qual", "SUM([Test Sales].[Sales])"),
        calc("Spaces", "SUM([Order ID])"),
    ])
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("C1", agg="NONE"), measure("Uses", agg="NONE"),
                                                                 measure("Spaces", agg="NONE")]), engine=engine)
    assert d(r, "Region", "C1")["East"] == pytest.approx(601)
    assert d(r, "Region", "Uses")["East"] == pytest.approx(1200)
    assert d(r, "Region", "Spaces")["East"] == pytest.approx(6)


# ---- S14: row-level security with USERNAME()/ISMEMBEROF() in a data source filter ----------------------------------
def _rls_wb():
    wb = workbook()
    wb["datasources"][0]["filters"] = [{
        "kind": "formula", "field": {"field": "Region", "agg": "NONE", "discrete": True},
        "formula": "ISMEMBEROF('Admins') OR [Customer] = USERNAME()"}]
    return wb


def test_s14_user_filter_with_ismemberof_and_username(engine):
    spec = sheet(columns=[pill("Customer")], rows=[measure("Sales")])
    ann = compile_sheet(_rls_wb(), spec, engine=engine, viewer=ViewerContext(username="Ann"))
    assert set(table(ann, "Customer")) == {("Ann",)}
    admin = compile_sheet(_rls_wb(), spec, engine=engine, viewer=ViewerContext(username="x", groups=frozenset({"Admins"})))
    assert len(admin["rows"]) == 8
    nobody = compile_sheet(_rls_wb(), spec, engine=engine, viewer=ViewerContext(username="zed"))
    assert nobody["rows"] == []


# ---- X6: top N with a dimension filter and with a context filter ----------------------------------------------------
def _top1(context=False):
    return {"field": pill("Category"), "kind": "top", "top": {"by": measure("Sales"), "direction": "top", "n": 1}, "context": context}


def _region(values, context=False):
    return {"field": pill("Region"), "kind": "categorical", "values": values, "exclude": False, "context": context}


def test_x6_top_n_with_a_plain_dimension_filter_is_independent(engine):
    # both are dimension-stage filters: Technology is the top category overall (1450), then Region=East keeps its East rows
    r = compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales")], filters=[_top1(), _region(["East"])]), engine=engine)
    assert d(r, "Category", "Sales") == {"Technology": 300.0}


def test_x6_context_filter_makes_top_n_relative_to_it(engine):
    # Region=West as a CONTEXT filter: top category within West is Technology (400); Furniture (150) is not
    r = compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales")],
                                        filters=[_top1(), _region(["West"], context=True)]), engine=engine)
    assert d(r, "Category", "Sales") == {"Technology": 400.0}
    # context Region=South: Technology (500) again; Region=North: Technology (250)
    r = compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[measure("Sales")],
                                        filters=[_top1(), _region(["North"], context=True)]), engine=engine)
    assert d(r, "Category", "Sales") == {"Technology": 250.0}


# ---- V14: sort by a table-calc value ---------------------------------------------------------------------------------
def test_v14_sort_by_table_calc_value(engine):
    rank = measure("Sales", table_calc={"type": "rank", "computeUsing": "table_across", "direction": "desc"})
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales"), rank],
                 sort=[{"field": "Region", "by": "field", "pill": rank, "direction": "asc", "order": []}])
    r = compile_sheet(workbook(), spec, engine=engine)
    sales = [i for i, c in enumerate(r["columns"]) if c["field"] == "Sales"][0]
    values = [row[sales] for row in r["rows"]]
    assert values == sorted(values, reverse=True)      # rank 1 (largest sales) first
    rank_col = [i for i, c in enumerate(r["columns"]) if c["field"] == "Sales"][1]
    ranks = [row[rank_col] for row in r["rows"]]
    assert ranks == sorted(ranks)
    spec["sort"][0]["direction"] = "desc"
    r = compile_sheet(workbook(), spec, engine=engine)
    assert [row[rank_col] for row in r["rows"]] == sorted(ranks, reverse=True)


def test_v14_sort_by_a_calculation_that_is_not_in_the_view_is_a_clear_error(engine):
    rank = measure("Sales", table_calc={"type": "rank", "computeUsing": "table_across"})
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales")],
                 sort=[{"field": "Region", "by": "field", "pill": rank, "direction": "asc", "order": []}])
    with pytest.raises(ValueError, match="table calculation"):
        compile_sheet(workbook(), spec, engine=engine)


# ---- P8 / P7: quick table calcs along other addressings ---------------------------------------------------------------
def test_p8_percent_of_total_across_down_and_cell(engine):
    def run(using):
        tc = {"type": "percent_of_total", "computeUsing": using}
        return compile_sheet(workbook(), sheet(columns=[pill("Category")], rows=[pill("Region"), measure("Sales", table_calc=tc)]), engine=engine)
    down = run("table_down")
    totals = {}
    cat, reg, val = field_index(down, "Category"), field_index(down, "Region"), [i for i, c in enumerate(down["columns"]) if c["role"] == "measure"][0]
    for row in down["rows"]:
        totals.setdefault(row[cat], 0.0)
        totals[row[cat]] += row[val] or 0.0
    assert all(v == pytest.approx(1.0) for v in totals.values())      # down: each category's column sums to 100%
    across = run("table_across")
    sums = {}
    for row in across["rows"]:
        sums.setdefault(row[reg], 0.0)
        sums[row[reg]] += row[val] or 0.0
    assert all(v == pytest.approx(1.0) for v in sums.values())        # across: each region's row sums to 100%
    cell = run("cell")
    assert all(row[val] == pytest.approx(1.0) for row in cell["rows"] if row[val] is not None)


def test_p8_percentile_quick_calc_runs(engine):
    tc = {"type": "percentile", "computeUsing": "table_across"}
    r = compile_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales", table_calc=tc)]), engine=engine)
    vals = sorted(row[1] for row in r["rows"])
    assert vals[0] == pytest.approx(0.0) and vals[-1] == pytest.approx(1.0)


# ---- F23: LOD with Measure Values ------------------------------------------------------------------------------------------
def test_f23_lod_inside_measure_values(engine):
    wb = workbook(calcs=[calc("RegionSales", "{FIXED [Region] : SUM([Sales])}"), calc("Share", "SUM([Sales]) / SUM([RegionSales])")])
    spec = sheet(columns=[pill(":Measure Names")], rows=[pill("Region")], label=[pill(":Measure Values", discrete=False)],
                 measure_values=[measure("Sales"), measure("Share", agg="NONE")])
    r = compile_sheet(wb, spec, engine=engine)
    assert r["measureNames"] == ["SUM(Sales)", "Share"]
    names, vals, reg = field_index(r, ":Measure Names"), field_index(r, ":Measure Values"), field_index(r, "Region")
    got = {(row[reg], row[names]): row[vals] for row in r["rows"]}
    assert got[("East", "SUM(Sales)")] == pytest.approx(600.0)
    assert got[("East", "Share")] == pytest.approx(600.0 / (600.0 * 3))      # SUM(Sales) / SUM(per-row LOD value): 3 East rows


# ---- F18 / F24: every aggregate / window function exists and runs ------------------------------------------------------------
@pytest.mark.parametrize("formula", [
    "CORR([Sales], [Profit])", "COVAR([Sales], [Profit])", "COVARP([Sales], [Profit])", "STDEV([Sales])", "STDEVP([Sales])",
    "VAR([Sales])", "VARP([Sales])", "MEDIAN([Sales])", "PERCENTILE([Sales], 0.9)", "COUNTD([Region])", "ATTR([Region])"])
def test_f18_aggregates_run(engine, formula):
    wb = workbook(calcs=[calc("A", formula)])
    r = compile_sheet(wb, sheet(columns=[pill("Category")], rows=[measure("A", agg="NONE")]), engine=engine)
    assert len(r["rows"]) == 3


@pytest.mark.parametrize("formula", [
    "WINDOW_SUM(SUM([Sales]))", "WINDOW_AVG(SUM([Sales]))", "WINDOW_MIN(SUM([Sales]))", "WINDOW_MAX(SUM([Sales]))",
    "WINDOW_MEDIAN(SUM([Sales]))", "WINDOW_COUNT(SUM([Sales]))", "WINDOW_STDEV(SUM([Sales]))", "WINDOW_VAR(SUM([Sales]))",
    "WINDOW_PERCENTILE(SUM([Sales]), 0.5)", "WINDOW_CORR(SUM([Sales]), SUM([Profit]))", "WINDOW_COVAR(SUM([Sales]), SUM([Profit]))",
    "LOOKUP(SUM([Sales]), -1)", "FIRST()", "LAST()", "INDEX()", "SIZE()", "TOTAL(SUM([Sales]))", "RANK_MODIFIED(SUM([Sales]))",
    "RANK_PERCENTILE(SUM([Sales]))", "RUNNING_MAX(SUM([Sales]))", "RUNNING_COUNT(SUM([Sales]))"])
def test_f24_table_calc_functions_run(engine, formula):
    wb = workbook(calcs=[calc("T", formula)])
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("T", agg="NONE")]), engine=engine)
    assert len(r["rows"]) == 4


# ---- P6: a date parameter whose value is "today" ---------------------------------------------------------------------------------
def test_p6_date_parameter_today(engine):
    import datetime as dt
    wb = workbook(calcs=[calc("Age", "DATEDIFF('day', [Order Date], [Parameters].[AsOf])")],
                  parameters=[{"name": "AsOf", "type": "date", "value": "today"}])
    r = compile_sheet(wb, sheet(columns=[pill("Order ID")], rows=[measure("Age", agg="NONE")]), engine=engine)
    first = d(r, "Order ID", "Age")[1]
    assert first == (dt.date.today() - dt.date(2023, 1, 5)).days
    r = compile_sheet(wb, sheet(columns=[pill("Order ID")], rows=[measure("Age", agg="NONE")]), engine=engine,
                      parameter_values={"AsOf": "2023-01-15"})
    assert d(r, "Order ID", "Age")[1] == 10


# ---- F2: DATEPARSE with Tableau (Java-style) format strings ------------------------------------------------------------------------
@pytest.mark.parametrize("fmt,text,expected", [
    ("yyyy-MM-dd", "2024-03-05", "2024-03-05 00:00:00"),
    ("dd/MM/yyyy", "05/03/2024", "2024-03-05 00:00:00"),
    ("MM/dd/yyyy", "03/05/2024", "2024-03-05 00:00:00"),
    ("yyyyMMdd", "20240305", "2024-03-05 00:00:00"),
    ("d MMM yyyy", "5 Mar 2024", "2024-03-05 00:00:00"),
    ("MMMM d, yyyy", "March 5, 2024", "2024-03-05 00:00:00"),
    ("yyyy-MM-dd HH:mm:ss", "2024-03-05 14:07:09", "2024-03-05 14:07:09"),
    ("yyyy-MM-dd hh:mm a", "2024-03-05 02:07 PM", "2024-03-05 14:07:00"),
    ("yy-MM-dd", "24-03-05", "2024-03-05 00:00:00"),
])
def test_f2_dateparse_format_strings(engine, fmt, text, expected):
    wb = workbook(calcs=[calc("P", "DATEPARSE('%s', '%s')" % (fmt, text))])
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("P", agg="NONE")]), engine=engine)
    value = r["rows"][0][field_index(r, "P")]
    assert str(value).replace("T", " ") == expected


def test_f2_dateparse_of_garbage_is_null(engine):
    wb = workbook(calcs=[calc("P", "DATEPARSE('yyyy-MM-dd', 'not a date')")])
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("P", agg="NONE")]), engine=engine)
    assert r["rows"][0][field_index(r, "P")] is None


# ---- ix-missing-1: the date pill's "Show Missing Values" (sheet.showMissing = [pill display names]) --------------------------------------------------
def _month_sheet(show):
    spec = sheet(columns=[pill("Order Date", discrete=True, date={"part": "month", "mode": "trunc"})], rows=[measure("Sales")])
    if show is not None:
        spec["showMissing"] = show
    return spec


def test_show_missing_values_fills_the_months_without_sales(engine):
    name = compile_sheet(workbook(), _month_sheet(None), engine=engine)["columns"][0]["name"]
    plain = compile_sheet(workbook(), _month_sheet(None), engine=engine)
    months = [str(r[0])[:7] for r in plain["rows"]]
    assert "2024-03" not in months and "2023-03" in months              # March 2024 has no sales, March 2023 has
    filled = compile_sheet(workbook(), _month_sheet([name]), engine=engine)
    got = {str(r[0])[:7]: r[1] for r in filled["rows"]}
    assert got["2024-03"] is None and got["2024-04"] is None and got["2023-12"] is None   # every month between the first and last member
    assert len(filled["rows"]) == 18 and got["2023-03"] == pytest.approx(550.0)           # 2023-01 .. 2024-06
    other = compile_sheet(workbook(), _month_sheet(["SOMETHING ELSE"]), engine=engine)
    assert len(other["rows"]) == len(plain["rows"])                     # only the listed pills are filled


def test_show_missing_values_on_the_month_year_pill(engine):
    spec = sheet(columns=[pill("Order Date", discrete=True, date={"part": "monthyear", "mode": "trunc"})], rows=[measure("Sales")])
    name = compile_sheet(workbook(), spec, engine=engine)["columns"][0]["name"]
    spec["showMissing"] = [name]
    got = {str(r[0])[:7]: r[1] for r in compile_sheet(workbook(), spec, engine=engine)["rows"]}
    assert len(got) == 18 and got["2024-03"] is None


# ---- ix-calc-1: AGG(): a calculation that is already an aggregate is used as is ---------------------------------------------------------------------------
RATIO = [{"datasource": "ds_test_sales", "name": "Profit Ratio", "formula": "SUM([Profit]) / SUM([Sales])"}]


@pytest.mark.parametrize("agg", ["AGG", "SUM", "AVG", "NONE"])
def test_aggregate_calc_pill_with_any_aggregation_is_the_formula_as_is(engine, agg):
    wb = workbook(calcs=RATIO)
    res = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Profit Ratio", agg=agg)]), engine=engine)
    got = {r[field_index(res, "Region")]: r[field_index(res, "Profit Ratio")] for r in res["rows"]}
    assert got["East"] == pytest.approx(80.0 / 600.0) and got["South"] == pytest.approx(146.0 / 700.0)
    assert "SUM(SUM" not in res["sql"].upper().replace(" ", "")


def test_agg_on_a_plain_field_is_a_clear_error(engine):
    with pytest.raises(Exception, match="AGG"):
        compile_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales", agg="AGG")]), engine=engine)


def test_sort_filter_and_table_calc_over_an_aggregate_calc(engine):
    wb = workbook(calcs=RATIO)
    ratio = measure("Profit Ratio", agg="AGG")
    sorted_res = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[ratio],
                                         sort=[{"field": "Region", "by": "field", "pill": ratio, "direction": "desc", "order": []}]), engine=engine)
    values = [r[field_index(sorted_res, "Profit Ratio")] for r in sorted_res["rows"]]
    assert values == sorted(values, reverse=True)
    flt = {"kind": "range", "field": ratio, "min": 0.2, "max": None}
    filtered = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[ratio], filters=[flt]), engine=engine)
    assert {r[field_index(filtered, "Region")] for r in filtered["rows"]} == {"West", "South"}      # 0.2333, 0.2086; East 0.133, North 0.18
    running = measure("Profit Ratio", agg="AGG", table_calc={"type": "running_total", "computeUsing": "table_across"})
    res = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[running]), engine=engine)
    col = [i for i, c in enumerate(res["columns"]) if c["field"] == "Profit Ratio"][0]
    totals = [r[col] for r in sorted(res["rows"], key=lambda r: r[0])]
    assert totals == sorted(totals)                                  # a running total of positive ratios grows
