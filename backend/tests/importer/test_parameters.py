# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.parameters import parse_parameters
from .conftest import codes, corpus_root, new_report


def test_flagship_parameters():
    rep = new_report()
    params, names = parse_parameters(corpus_root("retail_exasol.twb"), rep)
    assert names == {"Parameter 1": "Top N", "Parameter 2": "Metric", "Parameter 3": "Start Date", "Parameter 4": "Show Returns"}
    p = {x["name"]: x for x in params}
    assert p["Top N"] == {"name": "Top N", "internalName": "Parameter 1", "type": "integer", "value": 5,
                          "allowed": {"kind": "range", "min": 1, "max": 50, "step": 1}}
    assert p["Metric"]["value"] == "Sales" and p["Metric"]["type"] == "string"
    assert p["Metric"]["allowed"] == {"kind": "list", "list": [{"value": "Sales", "alias": "Sales"},
                                                                {"value": "Profit", "alias": "Profit"}]}
    assert p["Start Date"]["type"] == "date" and p["Start Date"]["value"] == "2023-01-01" and p["Start Date"]["allowed"] == {"kind": "all"}
    assert p["Show Returns"]["type"] == "boolean" and p["Show Returns"]["value"] is False
    assert p["Show Returns"]["allowed"]["list"] == [{"value": True, "alias": "Yes"}, {"value": False, "alias": "No"}]
    assert {e["name"] for e in rep.entries if e["kind"] == "parameter"} == {"Top N", "Metric", "Start Date", "Show Returns"}
    assert not codes(rep, "amber") and not codes(rep, "red")


def test_datetime_parameter_is_amber_date():
    rep = new_report()
    params, _ = parse_parameters(corpus_root("trino_customsql.twb"), rep)
    p = {x["name"]: x for x in params}
    assert p["Cutoff"]["type"] == "date" and p["Cutoff"]["value"] == "2024-01-01"
    assert "datetime_parameter" in codes(rep, "amber")
    assert p["Rate"] == {"name": "Rate", "internalName": "Parameter 3", "type": "real", "value": 0.5,
                         "allowed": {"kind": "range", "min": 0.0, "max": 1.0, "step": 0.1}}
    assert p["Region Filter"]["allowed"]["list"] == [{"value": "EMEA", "alias": "EMEA"}, {"value": "APAC", "alias": "APAC"}]


def test_no_parameters():
    rep = new_report()
    assert parse_parameters(corpus_root("mysql_orders.twb"), rep) == ([], {})
