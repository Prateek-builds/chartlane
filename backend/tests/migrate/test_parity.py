# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.migrate.parity import check_view, check_workbook, compare_tables


def res(cols, rows):
    """A /api/query QueryResult: cols = [(name, role)]"""
    return {"columns": [{"key": "c%d" % i, "name": n, "role": r} for i, (n, r) in enumerate(cols)], "rows": rows}


def test_match_ignores_row_order_and_column_naming_of_aggregates():
    csv = "Category,Sales\nOffice,500\nFurniture,1000.5\n"
    r = compare_tables(csv, res([("Category", "dimension"), ("SUM(Sales)", "measure")], [["Furniture", 1000.5], ["Office", 500.0]]))
    assert r["status"] == "match" and r["rowsTableau"] == 2 and r["rowsChartLane"] == 2 and r["diffs"] == []


def test_value_difference_reports_key_column_and_both_values():
    csv = "Category,Sales\nFurniture,1000.5\nOffice,500\n"
    r = compare_tables(csv, res([("Category", "dimension"), ("Sales", "measure")], [["Furniture", 1000.5], ["Office", 510.0]]))
    assert r["status"] == "diff" and r["diffs"] == [{"kind": "value", "key": ["Office"], "column": "Sales", "tableau": 500.0, "chartlane": 510.0}]


def test_missing_and_extra_rows():
    csv = "Region,Sales\nEast,1\nWest,2\n"
    r = compare_tables(csv, res([("Region", "dimension"), ("Sales", "measure")], [["East", 1.0], ["North", 3.0]]))
    kinds = sorted((d["kind"], tuple(d["key"])) for d in r["diffs"])
    assert r["status"] == "diff" and kinds == [("extra_row", ("North",)), ("missing_row", ("West",))]


def test_formatted_numbers_dates_and_nulls():
    csv = 'Day,Sales,Margin,Note\n1/5/2023,"$1,234.50",12.5%,\n2023-02-01,"(5)",0%,x\n'
    t = res([("Day", "dimension"), ("Sales", "measure"), ("Margin", "measure"), ("Note", "dimension")],
            [["2023-01-05", 1234.5, 0.125, None], ["2023-02-01", -5.0, 0.0, "x"]])
    assert compare_tables(csv, t)["status"] == "match"


def test_rounding_to_shown_decimals_is_tolerated_but_real_differences_are_not():
    csv = "K,V\na,1234.57\nb,10\n"
    ok = res([("K", "dimension"), ("V", "measure")], [["a", 1234.5678], ["b", 10.0]])
    assert compare_tables(csv, ok)["status"] == "match"                      # the CSV shows 2 decimals
    bad = res([("K", "dimension"), ("V", "measure")], [["a", 1234.60], ["b", 10.0]])
    assert compare_tables(csv, bad)["status"] == "diff"


def test_measure_names_and_positional_fallback():
    csv = "Measure Names,Measure Values\nSales,100\nProfit,10\n"
    t = res([(":Measure Names", "dimension"), (":Measure Values", "measure")], [["Sales", 100.0], ["Profit", 10.0]])
    assert compare_tables(csv, t)["status"] == "match"
    csv2 = "A,B\nx,1\n"
    t2 = res([("Alpha", "dimension"), ("Beta", "measure")], [["x", 1.0]])
    assert compare_tables(csv2, t2)["status"] == "match"                      # same column count: matched by position
    t3 = res([("Alpha", "dimension")], [["x"]])
    r3 = compare_tables(csv2, t3)
    assert r3["status"] == "diff" and r3["diffs"][0]["kind"] == "columns"


def test_no_dimension_columns_and_duplicates_compare_as_sorted_lists():
    csv = "Sales\n3\n1\n2\n"
    assert compare_tables(csv, res([("SUM(Sales)", "measure")], [[1.0], [2.0], [3.0]]))["status"] == "match"
    assert compare_tables(csv, res([("SUM(Sales)", "measure")], [[1.0], [2.0], [4.0]]))["status"] == "diff"


def test_max_diffs_and_message():
    csv = "K,V\n" + "".join("k%d,%d\n" % (i, i) for i in range(30))
    t = res([("K", "dimension"), ("V", "measure")], [["k%d" % i, float(i + 1)] for i in range(30)])
    r = compare_tables(csv, t, max_diffs=5)
    assert r["status"] == "diff" and len(r["diffs"]) == 5 and "25 more" in r["message"]


def test_check_view_errors_and_check_workbook(tableau, tmp_path):
    from chartlane.migrate.state import MigrationState
    wb = {"sheets": {"Orders by Status": {}}, "dashboards": {"D": {}}}
    good = lambda w, sheet: res([("status", "dimension"), ("SUM(amount)", "measure")], [["Paid", 100.0], ["Refunded", 5.5]])  # noqa: E731
    r = check_view(tableau, "v-w3-1", good, wb, "Orders by Status")
    assert r["status"] == "match"

    def boom(w, sheet):
        raise RuntimeError("engine down")
    r = check_view(tableau, "v-w3-1", boom, wb, "Orders by Status")
    assert r["status"] == "error" and "engine down" in r["message"]
    r = check_view(tableau, "v-missing", good, wb, "Orders by Status")
    assert r["status"] == "error"
    st = MigrationState(str(tmp_path / "s.json"))
    views = [{"id": "v-w3-1", "name": "Orders by Status"}, {"id": "v-d", "name": "D"}]
    out = check_workbook(tableau, good, "w3", views, wb, st)
    assert out["Orders by Status"]["status"] == "match" and out["D"]["status"] == "skipped"
    assert st.get("parity")["w3"]["Orders by Status"]["status"] == "match"


def test_make_chartlane_query_runs_a_demo_sheet_through_the_api(chartlane):
    import json
    from pathlib import Path
    from chartlane.migrate.parity import make_chartlane_query
    wb = json.loads((Path(__file__).resolve().parents[3] / "demo" / "workbooks" / "sample.json").read_text())
    out = make_chartlane_query(chartlane)(wb, "Sales by Region")
    assert out["rows"] and out["columns"]
    with pytest.raises(RuntimeError):
        make_chartlane_query(chartlane)(wb, "No such sheet")


def test_end_to_end_tableau_csv_vs_chartlane_query(tableau, source_site, chartlane):
    """The fake Tableau returns a CSV; ChartLane answers the same sheet through /api/query on the demo data."""
    import json
    from pathlib import Path
    from chartlane.migrate.parity import make_chartlane_query
    wb = json.loads((Path(__file__).resolve().parents[3] / "demo" / "workbooks" / "sample.json").read_text())
    q = make_chartlane_query(chartlane)
    r = q(wb, "Sales by Region")
    header = ",".join(c["name"] for c in r["columns"])
    rows = [[("" if v is None else v) for v in row] for row in r["rows"]]
    source_site["viewData"]["v-x"] = header + "\n" + "\n".join(",".join(str(v) for v in row) for row in rows) + "\n"
    assert check_view(tableau, "v-x", q, wb, "Sales by Region")["status"] == "match"
    last = len(rows[-1]) - 1
    broken = [list(row) for row in rows]
    broken[-1][last] = float(broken[-1][last]) * 1.1 + 1
    source_site["viewData"]["v-y"] = header + "\n" + "\n".join(",".join(str(v) for v in row) for row in broken) + "\n"
    out = check_view(tableau, "v-y", q, wb, "Sales by Region")
    assert out["status"] == "diff" and out["diffs"]
