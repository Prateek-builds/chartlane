# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.labels import label_options
from tests.importer.conftest import corpus_root, sheet_el


def table(sheet, file):
    return sheet_el(corpus_root(file), sheet).find("table")


def test_real_file_mark_labels():
    assert label_options(table("Sheet 1", "filtering.twb")) == {"show": True, "cull": True}


def test_no_label_settings_gives_none():
    assert label_options(table("Sales by Category", "retail_exasol.twb")) is None
    assert label_options(None) is None


def test_worksheet_carries_labelOptions_and_is_no_longer_style_unmapped():
    from chartlane.importer.convert import import_bytes
    from tests.importer.conftest import real_bytes
    res = import_bytes(real_bytes("filtering.twb"), "filtering.twb")
    sheet = res["workbook"]["sheets"]["Sheet 1"]
    assert sheet["marks"]["labelOptions"] == {"show": True, "cull": True}
    assert "style_unmapped" not in {e["code"] for e in res["report"]["entries"] if e.get("code")}
