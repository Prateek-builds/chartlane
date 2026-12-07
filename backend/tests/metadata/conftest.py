# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest


def pill(field, agg="NONE"):
    return {"field": field, "agg": agg, "discrete": agg == "NONE", "date": None, "tableCalc": None, "alias": None}


def orders_wb():
    """Workbook 'Orders' (id 1): table SALES.ORDERS, calc Profit Ratio, 2 sheets and a dashboard."""
    return {
        "chartlane": "0.2", "name": "Orders",
        "datasources": [{"id": "ds_orders", "name": "Orders", "connection": {"kind": "exasol", "schema": "SALES"},
                         "relation": {"type": "table", "table": "[SALES].[ORDERS]", "sql": None},
                         "fields": [{"name": "Region", "datatype": "string", "role": "dimension"},
                                    {"name": "Sales", "datatype": "real", "role": "measure"},
                                    {"name": "Profit", "datatype": "real", "role": "measure"},
                                    {"name": "Order Date", "datatype": "date", "role": "dimension"}]}],
        "calcs": [{"datasource": "ds_orders", "name": "Profit Ratio", "formula": "SUM([Profit]) / SUM([Sales])  // [Ignored]", "datatype": "real", "role": "measure"},
                  {"datasource": "ds_orders", "name": "Label", "formula": "'[Region]' + [Region] + [Parameters].[Top N]", "datatype": "string", "role": "dimension"},
                  {"datasource": "ds_orders", "name": "Share", "formula": "SUM([Sales]) / SUM({FIXED : SUM([Sales])})", "datatype": "real", "role": "measure"}],
        "parameters": [{"name": "Top N", "type": "integer", "value": 10}],
        "sheets": {
            "By Region": {"datasource": "ds_orders", "columns": [pill("Profit Ratio", "AGG")], "rows": [pill("Region")],
                          "marks": {"type": "bar", "color": pill("Region"), "label": [pill("Sales", "SUM")], "detail": [], "tooltip": []},
                          "filters": [{"field": "Order Date"}], "sort": []},
            "Trend": {"datasource": "ds_orders", "columns": [pill("Order Date")], "rows": [pill("Sales", "SUM")],
                      "marks": {"type": "line", "detail": [], "tooltip": [], "label": []}, "filters": [], "sort": []},
        },
        "dashboards": {"Overview": {"size": {"mode": "automatic"}, "actions": [], "zones": [
            {"id": "root", "type": "container", "children": ["a", "b"]},
            {"id": "a", "type": "sheet", "sheet": "By Region"}, {"id": "b", "type": "container", "children": ["c"]},
            {"id": "c", "type": "sheet", "sheet": "Trend"}]}},
        "order": ["By Region", "Trend", "Overview"],
    }


def custom_sql_wb():
    """Workbook 'Customers' (id 2): custom SQL joining sales.orders and sales.customers; one sheet uses Region."""
    return {
        "chartlane": "0.2", "name": "Customers",
        "datasources": [{"id": "ds_c", "name": "Cust", "connection": {"kind": "exasol"},
                         "relation": {"type": "custom_sql", "table": None,
                                      "sql": "SELECT o.region, c.name FROM sales.orders o JOIN sales.customers c ON o.cid = c.id WHERE o.region = <Parameters.R>"},
                         "fields": [{"name": "region", "datatype": "string", "role": "dimension"}, {"name": "name", "datatype": "string", "role": "dimension"}]}],
        "calcs": [], "parameters": [{"name": "R", "type": "string", "value": "x"}],
        "sheets": {"Who": {"datasource": "ds_c", "columns": [pill("name")], "rows": [pill("region")], "marks": {"type": "text"}, "filters": [], "sort": []}},
        "dashboards": {}, "order": ["Who"],
    }


def published_wb():
    """Workbook 'Consumer' (id 3) built on published data source 9 ('Shared Sales')."""
    return {
        "chartlane": "0.2", "name": "Consumer",
        "datasources": [{"id": "ds_p", "name": "Shared", "published": {"id": 9, "name": "Shared Sales"},
                         "fields": [{"name": "Sales", "datatype": "real", "role": "measure"}]}],
        "calcs": [], "parameters": [],
        "sheets": {"Total": {"datasource": "ds_p", "columns": [pill("Sales", "SUM")], "rows": [], "marks": {"type": "text"}, "filters": [], "sort": []}},
        "dashboards": {}, "order": ["Total"],
    }


def shared_sales_ds():
    return {"id": 9, "name": "Shared Sales", "content": {"kind": "exasol", "connection": {"schema": "SALES"}, "table": "SALES.ORDERS"}}


@pytest.fixture
def metas():
    from chartlane.metadata.extract import analyze_workbook
    return [analyze_workbook(orders_wb(), 1, "Orders"), analyze_workbook(custom_sql_wb(), 2, "Customers"),
            analyze_workbook(published_wb(), 3, "Consumer")]


@pytest.fixture
def graph(metas):
    from chartlane.metadata.lineage import build_graph
    return build_graph(metas, [shared_sales_ds()])
