# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-11: an extract keeps its origin connection, so scheduled refresh can work."""
from tests.importer.conftest import needs_hyper
import pytest

from chartlane.importer.convert import import_bytes
from chartlane.importer.dsmap import to_engine_description
from chartlane.importer.register import register_data_sources
from .conftest import corpus_bytes


def imp(name, tmp_path=None):
    return import_bytes(corpus_bytes(name), name, out_dir=str(tmp_path) if tmp_path else None)


def codes(res):
    return {e["code"] for e in res["report"]["entries"] if e.get("code")}


def test_origin_connection_is_kept_next_to_the_extract():
    res = imp("extract_exasol_origin.twb")
    ds = res["workbook"]["datasources"][0]
    assert (ds["connection"]["kind"], ds["connection"]["class"], ds["connection"]["mode"]) == ("exasol", "exasol", "extract")
    assert ds["connection"]["server"] == "exasol-prod.example.internal" and ds["connection"]["schema"] == "SALES"
    assert ds["relation"]["table"] == "[SALES].[ORDERS]" and ds["initialSql"]["placeholders"] == ["TableauServerUser"]
    assert ds["extract"] == {"hyper": "Data/Extracts/orders.hyper", "parquet": None, "tables": [], "enabled": True,
                             "mode": "incremental", "key": "Order Date"}
    assert "extract_no_origin" not in codes(res) and "extract_file_missing" in codes(res)       # a .twb has no extract file


def test_full_refresh_when_the_extract_is_not_incremental(tmp_path):
    xml = corpus_bytes("extract_exasol_origin.twb").replace(b" increment-key='[Order Date]' incremental-updates='true'", b"")
    ds = import_bytes(xml, "x.twb")["workbook"]["datasources"][0]
    assert ds["extract"]["mode"] == "full" and ds["extract"]["key"] is None and ds["connection"]["kind"] == "exasol"


def test_engine_description_keeps_origin_and_enables_the_extract():
    d = to_engine_description(imp("extract_exasol_origin.twb")["workbook"]["datasources"][0])
    assert d["kind"] == "exasol" and d["table"] == "SALES.ORDERS" and d["connection"]["host"] == "exasol-prod.example.internal"
    assert d["connection"]["identity"] == "initial_sql" and d["connection"]["secret_ref"] is None
    assert d["extract"] == {"enabled": True, "mode": "incremental", "key": "Order Date"}


def test_static_extract_without_origin_is_amber_extract_no_origin():
    for name in ("extract_sales.twb", "extract_sales.twbx"):
        res = imp(name)
        ds = res["workbook"]["datasources"][0]
        assert ds["connection"]["kind"] == "extract" and "extract_no_origin" in codes(res)
        e = [x for x in res["report"]["entries"] if x.get("code") == "extract_no_origin"][0]
        assert e["status"] == "amber" and "refresh" in e["message"].lower()
    cache = imp("extract_sales.twbx")                      # still no red
    assert cache["report"]["counts"]["red"] == 0


class Fakes:
    def __init__(self):
        self.published, self.stored = [], []

    def publish(self, name, content, ctype):
        self.published.append((name, content, ctype))
        return 55

    def store(self, ds_id, path):
        self.stored.append((ds_id, path))


@needs_hyper
def test_register_publishes_the_origin_with_extract_enabled_and_stores_the_parquet(tmp_path):
    wb = imp("extract_exasol_origin.twbx", tmp_path)["workbook"]
    f = Fakes()
    entries = register_data_sources(wb, f.publish, f.store)
    (name, content, ctype), = f.published
    assert ctype == "exasol" and content["datasource"]["kind"] == "exasol"
    assert content["datasource"]["extract"] == {"enabled": True, "mode": "incremental", "key": "Order Date"}
    assert f.stored and f.stored[0][0] == 55 and f.stored[0][1].endswith(".parquet")
    assert [e["code"] for e in entries] == ["credentials_needed"]
    assert wb["datasources"][0]["published"] == {"id": 55, "name": "Orders Extract"}


def test_register_without_extract_file_still_publishes_the_origin_for_a_first_refresh():
    wb = imp("extract_exasol_origin.twb")["workbook"]
    f = Fakes()
    register_data_sources(wb, f.publish, f.store)
    assert f.published[0][1]["datasource"]["extract"]["enabled"] is True and f.stored == []
