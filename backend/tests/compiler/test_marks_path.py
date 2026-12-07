# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-path: marks.path is a grouping dimension (like Detail) that orders the points a line connects."""
import pytest

from tests.conftest import SALES
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook


def with_path(path, **kw):
    s = sheet(columns=kw.pop("columns", [pill("Region")]), rows=kw.pop("rows", [measure("Sales", agg="SUM")]), **kw)
    s["marks"] = dict(s["marks"], path=path)
    return s


def test_a_path_dimension_groups_the_view_like_detail(engine):
    plain = compile_sheet(workbook(), with_path(None), engine=engine)
    pathed = compile_sheet(workbook(), with_path(pill("Category")), engine=engine)
    assert len(plain["rows"]) == 4 and len(pathed["rows"]) == len({(r[1], r[2]) for r in SALES})
    detail = sheet(columns=[pill("Region")], rows=[measure("Sales", agg="SUM")])
    detail["marks"] = dict(detail["marks"], detail=[pill("Category")])
    as_detail = compile_sheet(workbook(), detail, engine=engine)
    assert sorted(map(tuple, pathed["rows"]), key=repr) == sorted(map(tuple, as_detail["rows"]), key=repr)
    column = pathed["columns"][field_index(pathed, "Category")]
    assert column["shelf"] == "path" and column["agg"] == "NONE" and column["role"] == "dimension"


def test_path_does_not_touch_colour_and_is_not_attr(engine):
    r = compile_sheet(workbook(), with_path(pill("Category")), engine=engine)
    assert not any(c.get("shelf") == "color" for c in r["columns"])
    assert all(c.get("agg") != "ATTR" for c in r["columns"])


def test_rows_come_back_in_path_order_with_an_order_hint(engine):
    s = with_path(pill("Order Date"), columns=[], rows=[measure("Sales", agg="SUM")])
    r = compile_sheet(workbook(), s, engine=engine)
    dates = [row[field_index(r, "Order Date")] for row in r["rows"]]
    assert dates == sorted(dates) and len(dates) == len({x[4] for x in SALES})
    assert r["path"] == {"columns": [field_index(r, "Order Date")], "fields": ["Order Date"], "order": "ascending"}


def test_a_numeric_path_field_is_a_dimension_not_a_sum(engine):
    r = compile_sheet(workbook(), with_path(pill("Order ID"), columns=[], rows=[measure("Sales", agg="SUM")]), engine=engine)
    assert [row[field_index(r, "Order ID")] for row in r["rows"]] == sorted(x[0] for x in SALES)
    r2 = compile_sheet(workbook(), with_path({"field": "Order ID", "agg": "NONE", "discrete": False}, columns=[],
                                             rows=[measure("Sales", agg="SUM")]), engine=engine)
    assert len(r2["rows"]) == len(SALES)        # one row per record, not a single SUM(Order ID)


def test_several_path_pills_and_an_explicit_sort_comes_first(engine):
    s = with_path([pill("Category"), pill("Segment")], sort=[{"field": "Region", "by": "alpha", "direction": "desc", "order": []}])
    r = compile_sheet(workbook(), s, engine=engine)
    assert r["path"]["fields"] == ["Category", "Segment"]
    regions = [row[field_index(r, "Region")] for row in r["rows"]]
    assert regions == sorted(regions, reverse=True)
    for region in set(regions):
        keys = [(row[field_index(r, "Category")], row[field_index(r, "Segment")]) for row in r["rows"] if row[field_index(r, "Region")] == region]
        assert keys == sorted(keys)


def test_no_path_means_no_hint(engine):
    assert "path" not in compile_sheet(workbook(), with_path(None), engine=engine)
