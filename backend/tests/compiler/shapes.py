# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Eight sheet shapes shared by the dialect syntax test and the live-connector test (final-16)."""
from .test_sheet import measure, pill, sheet, workbook

DS = "ds_test_sales"

# (Order ID, Region, Category, Sales, Profit, Quantity, Order Date) with NULL regions / sales so NULL ordering matters
ROWS = [
    (1, "East", "Furniture", 100.5, 10.0, 2, "2024-01-15"),
    (2, "West", "Furniture", 250.0, -5.0, 1, "2024-01-20"),
    (3, "East", "Office", 80.25, 20.0, 4, "2024-02-03"),
    (4, "South", "Office", 310.0, 55.0, 3, "2024-02-14"),
    (5, "West", "Technology", 900.0, 300.0, 5, "2024-03-01"),
    (6, None, "Technology", 120.0, 12.0, 1, "2024-03-09"),
    (7, "South", "Furniture", None, 7.0, 2, "2024-04-02"),
    (8, "North", "Technology", 640.0, 90.0, 6, "2024-04-22"),
    (9, "East", "Furniture", 55.0, 5.5, 1, "2024-05-30"),
    (10, "North", "Office", 205.5, 40.0, 2, "2024-06-11"),
]
COLUMNS = ["Order ID", "Region", "Category", "Sales", "Profit", "Quantity", "Order Date"]
TYPES = {"Order ID": "BIGINT", "Region": "VARCHAR", "Category": "VARCHAR", "Sales": "DOUBLE", "Profit": "DOUBLE",
         "Quantity": "BIGINT", "Order Date": "DATE"}


def _desc_sort(field, by):
    return {"field": field, "by": "field", "pill": measure(by), "direction": "desc", "order": []}


def shapes():
    top = {"field": pill("Category"), "kind": "top", "top": {"by": measure("Sales"), "direction": "top", "n": 2}, "context": False}
    exclude = {"field": pill("Region"), "kind": "categorical", "values": ["West"], "exclude": True}
    return {
        "dim_sum": sheet(columns=[pill("Category")], rows=[measure("Sales")]),
        "sort_desc_by_measure": sheet(columns=[pill("Region")], rows=[measure("Sales"), measure("Profit")],
                                      sort=[_desc_sort("Region", "Profit")]),
        "top_n_filter": sheet(columns=[pill("Category")], rows=[measure("Sales")], filters=[top],
                              sort=[_desc_sort("Category", "Sales")]),
        "two_dims_asc": sheet(columns=[pill("Category")], rows=[pill("Region"), measure("Quantity"), measure("Sales", agg="AVG")],
                              sort=[{"field": "Region", "by": "field", "pill": measure("Quantity"), "direction": "asc", "order": []}]),
        "date_month": sheet(columns=[pill("Order Date", date={"part": "month", "mode": "trunc"})], rows=[measure("Sales")]),
        "running_total": sheet(columns=[pill("Category")],
                               rows=[measure("Sales", table_calc={"type": "running_total", "computeUsing": "table_across"})]),
        "percent_of_total_grand": sheet(columns=[pill("Category")],
                                        rows=[measure("Sales", table_calc={"type": "percent_of_total", "computeUsing": "table_across"})],
                                        totals={"grandRow": True}),
        "filter_exclude_countd": sheet(columns=[pill("Category")], rows=[measure("Region", agg="COUNTD"), measure("Profit", agg="MAX")],
                                       filters=[exclude]),
    }


def wb():
    return workbook()
