# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.ds_fields import ds_field_formulas
from chartlane.compiler.errors import FormulaError


def test_group_set_and_bin_formulas():
    ds = {
        "groups": [
            {"name": "Region (group)", "field": "Region",
             "members": {"Coast": ["East", "West"], "Middle": ["Central"]}},
            {"name": "Region other", "field": "Region",
             "members": {"Coast": ["East"]}, "includeOther": True},
        ],
        "sets": [{"name": "Top Customers", "field": "Customer",
                  "members": ["Ann", "Gus"]}],
        "bins": [{"name": "Sales (bin)", "field": "Sales", "size": 100}],
    }
    formulas, sets = ds_field_formulas(ds, ["Region", "Customer", "Sales"])
    assert formulas["Region (group)"] == (
        "IF ISNULL([Region]) THEN NULL ELSE CASE [Region] "
        "WHEN 'East' THEN 'Coast' WHEN 'West' THEN 'Coast' "
        "WHEN 'Central' THEN 'Middle' ELSE [Region] END END"
    )
    assert formulas["Region other"] == (
        "IF ISNULL([Region]) THEN NULL ELSE CASE [Region] "
        "WHEN 'East' THEN 'Coast' ELSE 'Other' END END"
    )
    assert formulas["Top Customers"] == (
        "IF [Customer] IN ('Ann', 'Gus') THEN TRUE ELSE FALSE END"
    )
    assert formulas["Sales (bin)"] == "FLOOR([Sales] / 100) * 100"
    assert sets == {"Top Customers"}


def test_quoting_exclude_and_parameterized_bin():
    ds = {
        "groups": [{"name": "Quoted", "field": "A]B", "includeOther": True,
                    "members": {"O'Neil": ["O'Brien", 2, True]}}],
        "sets": [{"name": "Excluded", "field": "A]B", "exclude": True,
                  "members": [False, 3.5, "O'Brien"]}],
        "bins": [{"name": "Param bin", "field": "A]B",
                  "sizeParam": "Size]Param", "peg": 5}],
    }
    formulas, sets = ds_field_formulas(ds, [])
    assert formulas["Quoted"] == (
        "IF ISNULL([A]]B]) THEN NULL ELSE CASE [A]]B] "
        "WHEN 'O''Brien' THEN 'O''Neil' WHEN 2 THEN 'O''Neil' "
        "WHEN TRUE THEN 'O''Neil' ELSE 'Other' END END"
    )
    assert formulas["Excluded"] == (
        "IF [A]]B] IN (FALSE, 3.5, 'O''Brien') THEN FALSE ELSE TRUE END"
    )
    assert formulas["Param bin"] == (
        "FLOOR(([A]]B] - 5) / [Parameters].[Size]]Param]) "
        "* [Parameters].[Size]]Param] + 5"
    )
    assert sets == {"Excluded"}


def test_duplicate_names_are_case_insensitive():
    spec = {"sets": [{"name": "Top Customers", "field": "Customer"}]}
    try:
        ds_field_formulas(spec, {"top customers"})
    except FormulaError as exc:
        assert str(exc) == "Duplicate field name [Top Customers]"
    else:
        assert False, "expected FormulaError"

    assert ds_field_formulas({}, ["Anything"]) == ({}, set())
