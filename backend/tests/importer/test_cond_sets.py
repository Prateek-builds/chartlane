# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M13g #6: computed sets (top N, top N by parameter, condition) are imported as set definitions the engine can evaluate."""
from chartlane.importer.convert import import_bytes
from .conftest import corpus_bytes


def imp():
    return import_bytes(corpus_bytes("condition_sets.twb"), "c.twb")


def sets():
    return {s["name"]: s for s in imp()["workbook"]["datasources"][0]["sets"]}


def test_top_n_literal_by_parameter_and_condition():
    s = sets()
    assert s["Top Statuses"] == {"name": "Top Statuses", "field": "status", "exclude": False,
                                 "top": {"n": 2, "by": {"field": "amount", "agg": "SUM"}, "direction": "top"}}
    assert s["Top By Param"] == {"name": "Top By Param", "field": "status", "exclude": False,
                                 "top": {"nParam": "Top N", "by": {"field": "amount", "agg": "AVG"}, "direction": "bottom"}}
    assert s["Big Statuses"] == {"name": "Big Statuses", "field": "status", "exclude": False, "condition": "SUM([amount]) > 100"}
    assert not [k for v in s.values() for k in v if k == "members"]


def test_report_is_green_for_these_sets():
    res = imp()
    e = [x for x in res["report"]["entries"] if x["kind"] == "set"]
    assert sorted(x["name"] for x in e) == ["orders (shop)/Big Statuses", "orders (shop)/Top By Param", "orders (shop)/Top Statuses"]
    assert {x["status"] for x in e} == {"green"} and "set_not_supported" not in {x.get("code") for x in res["report"]["entries"]}


def test_real_retail_shape_top_n_by_parameter_is_now_a_set():
    from tests.importer.conftest import real_bytes
    ds = import_bytes(real_bytes("shapes_test.twb"), "s.twb")["workbook"]["datasources"][0]
    top = [s for s in ds["sets"] if s["name"] == "Top Customers by Profit"]
    assert top and top[0]["top"]["by"] == {"field": "Profit", "agg": "SUM"} and top[0]["top"].get("nParam") and top[0]["top"]["direction"] == "top"
