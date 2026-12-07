# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Data source filters saved on the data source (categorical members and ranges) apply to every sheet that uses it."""
import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_remaining_m5_probes import d
from .test_sheet import measure, pill, sheet, workbook


def _dim(name):
    return {"field": name, "agg": "NONE", "discrete": True}


def _wb(*filters):
    wb = workbook()
    wb["datasources"][0]["filters"] = list(filters)
    return wb


def _categorical(field, values, exclude=False):
    return {"kind": "categorical", "field": _dim(field), "values": values, "exclude": exclude, "context": True, "show": False}


def _range(field, low, high):
    return {"kind": "range", "field": {"field": field, "agg": "NONE", "discrete": False}, "min": low, "max": high,
            "context": True, "show": False}


def test_categorical_members_filter_every_sheet(engine):
    wb = _wb(_categorical("Region", ["East"]))
    by_region = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert set(d(by_region, "Region", "Sales")) == {"East"}
    by_customer = compile_sheet(wb, sheet(columns=[pill("Customer")], rows=[measure("Sales")]), engine=engine)
    unfiltered = compile_sheet(workbook(), sheet(columns=[pill("Customer")], rows=[measure("Sales")]), engine=engine)
    assert 0 < len(by_customer["rows"]) < len(unfiltered["rows"])


def test_excluded_members_are_removed(engine):
    wb = _wb(_categorical("Region", ["East"], exclude=True))
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert "East" not in d(r, "Region", "Sales") and len(r["rows"]) >= 1


def test_range_filter_on_a_date_field(engine):
    wb = _wb(_range("Order Date", "2024-01-01", "2024-03-31"))
    r = compile_sheet(wb, sheet(columns=[pill("Order Date")], rows=[measure("Sales")]), engine=engine)
    plain = compile_sheet(_wb(), sheet(columns=[pill("Order Date")], rows=[measure("Sales")]), engine=engine)
    assert 0 < len(r["rows"]) < len(plain["rows"])
    assert all("2024-01-01" <= str(row[0])[:10] <= "2024-03-31" for row in r["rows"])


def test_two_filters_combine_and_none_means_unfiltered(engine):
    wb = _wb(_categorical("Region", ["East", "West"]), _categorical("Region", ["East"]))
    r = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert set(d(r, "Region", "Sales")) == {"East"}
    plain = compile_sheet(_wb(), sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert len(plain["rows"]) > 1
