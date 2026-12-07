# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M13g #1: file and extract-only connections can be rebound to a published data source (amber 'rebound', not red)."""
from chartlane.importer.convert import import_bytes
from .conftest import corpus_bytes

TARGET = {"id": 7, "name": "Retail"}


def codes(res, status=None):
    return [(e["code"], e["status"]) for e in res["report"]["entries"] if e.get("code") and (status is None or e["status"] == status)]


def test_without_rebind_an_excel_source_is_red():
    res = import_bytes(corpus_bytes("excel_source.twb"), "e.twb")
    assert ("connection_unsupported", "red") in codes(res) and res["report"]["status"] == "red"


def test_rebind_turns_red_into_amber_and_links_the_published_source():
    res = import_bytes(corpus_bytes("excel_source.twb"), "e.twb", rebind=dict(TARGET))
    ds = res["workbook"]["datasources"][0]
    assert ds["published"] == TARGET
    assert not [c for c in codes(res) if c[0] == "connection_unsupported"]
    e = [x for x in res["report"]["entries"] if x.get("code") == "datasource_rebound"]
    assert [(x["kind"], x["status"]) for x in e] == [("datasource", "amber")] and "Retail" in e[0]["message"] and "excel-direct" in e[0]["message"]
    assert res["report"]["status"] == "amber" and res["report"]["counts"]["red"] == 0


def test_static_extracts_are_rebound_too_but_real_connections_are_left_alone():
    res = import_bytes(corpus_bytes("extract_sales.twb"), "x.twb", rebind=dict(TARGET))
    assert res["workbook"]["datasources"][0]["published"] == TARGET and "extract_no_origin" not in [c for c, _ in codes(res)]
    live = import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb", rebind=dict(TARGET))
    assert "published" not in live["workbook"]["datasources"][0] or not live["workbook"]["datasources"][0].get("published")
    assert live["report"]["status"] == "green"
    origin = import_bytes(corpus_bytes("extract_exasol_origin.twb"), "o.twb", rebind=dict(TARGET))
    assert not origin["workbook"]["datasources"][0].get("published")           # an extract WITH an origin keeps its connection


def test_no_rebind_means_nothing_changes():
    a = import_bytes(corpus_bytes("excel_source.twb"), "e.twb")["workbook"]
    b = import_bytes(corpus_bytes("excel_source.twb"), "e.twb", rebind=None)["workbook"]
    assert a == b
