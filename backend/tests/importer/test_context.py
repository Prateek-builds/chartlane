# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import build_context
from .conftest import corpus_root


def test_flagship_context():
    ctx = build_context(corpus_root("retail_exasol.twb"), "retail_exasol")
    assert ctx["ds_ids"] == {"federated.0r8n4e1": "ds_orders_sales"}
    assert ctx["ds_captions"] == {"federated.0r8n4e1": "Orders (SALES)"}
    fn = ctx["field_names"]["federated.0r8n4e1"]
    assert fn["Region"] == "Region" and fn["Customer Name"] == "Customer Name"
    assert fn["Calculation_1001"] == "Profit Ratio" and fn["Region (group)"] == "Region (group)" and fn["Key Regions"] == "Key Regions"
    assert ctx["params"] == {"Parameter 1": "Top N", "Parameter 2": "Metric", "Parameter 3": "Start Date", "Parameter 4": "Show Returns"}
    assert ctx["windows"]["Top Customers"]["cards"] == [{"type": "parameter", "param": "[Parameters].[Parameter 1]"}]
    assert {"type": "filter", "param": "[federated.0r8n4e1].[none:Region:nk]"} in ctx["windows"]["Sales by Category"]["cards"]
    assert ctx["sheet_names"] == ["Sales by Category", "Monthly Trend", "Crosstab", "Top Customers", "Running Total",
                                  "Dual Axis", "Groups and Bins"]
    assert ctx["dashboards"] == {"Overview": ["Sales by Category", "Monthly Trend", "Top Customers", "Crosstab"]}


def test_ids_are_unique_and_parameters_excluded():
    ctx = build_context(corpus_root("relationships_blend.twb"), "x")
    assert list(ctx["ds_ids"].values()) == ["ds_orders_returns", "ds_targets_csv_in_exasol"]
    assert "Parameters" not in ctx["ds_ids"]


def test_tds_context_uses_name():
    ctx = build_context(corpus_root("shared_source.tds"), "shared_source")
    assert ctx["ds_ids"] == {"federated.4d4d4d": "ds_shared_source"} and ctx["sheet_names"] == [] and ctx["windows"] == {}
    assert ctx["field_names"]["federated.4d4d4d"]["Calculation_4001"] == "Amount per Order"
    assert ctx["field_names"]["federated.4d4d4d"]["region"] == "region"
