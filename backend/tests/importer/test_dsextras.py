# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from lxml import etree

from chartlane.importer.convert import build_context
from chartlane.importer.dsextras import parse_datasource_extras
from .conftest import corpus_root, ds_el, new_report


def P(field):
    return {"field": field, "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}


def test_week_start_and_datasource_filter():
    root = corpus_root("trino_customsql.twb")
    rep = new_report()
    out = parse_datasource_extras(ds_el(root, "federated.1t9x3k"), build_context(root), rep, "Revenue (custom SQL)")
    assert out == {"startOfWeek": "monday",
                   "filters": [{"field": P("region"), "kind": "categorical", "context": False, "values": ["EMEA"],
                                "exclude": False, "show": False}]}
    assert ("filter", "Revenue (custom SQL)/region") in {(e["kind"], e["name"]) for e in rep.entries}


def test_nothing_to_report_gives_empty_dict():
    root = corpus_root("mysql_orders.twb")
    assert parse_datasource_extras(ds_el(root, "mysql.0z1y2x"), build_context(root), new_report(), "orders (shop)") == {}


def test_fiscal_year_start_by_name_or_number():
    for raw, want in (("july", 7), ("4", 4), ("January", 1)):
        el = etree.fromstring("<datasource name='d'><date-options start-of-week='Sunday' fiscal-year-start='%s'/></datasource>" % raw)
        out = parse_datasource_extras(el, {"field_names": {}, "params": {}, "ds_ids": {}}, new_report(), "d")
        assert out == {"startOfWeek": "sunday", "fiscalYearStart": want}
