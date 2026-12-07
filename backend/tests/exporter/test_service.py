# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import io
import os
import zipfile

import pytest

from tests.importer.conftest import corpus_bytes, needs_hyper
from chartlane.importer.convert import import_bytes


@pytest.fixture(autouse=True)
def store_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "extracts"))
    return tmp_path


def test_twb_and_twbx_bytes_and_report():
    from chartlane.exporter.service import export_workbook_bytes
    wb = import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb")["workbook"]
    xml, rep = export_workbook_bytes(wb, "twb", "orders")
    assert xml.lstrip().startswith(b"<?xml") and isinstance(rep, list)
    data, _ = export_workbook_bytes(wb, "twbx", "orders")
    assert zipfile.ZipFile(io.BytesIO(data)).namelist()[0] == "orders.twb"
    with pytest.raises(ValueError):
        export_workbook_bytes(wb, "pdf", "orders")


def test_the_input_is_not_modified():
    from chartlane.exporter.service import export_workbook_bytes
    wb = import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb")["workbook"]
    import copy
    before = copy.deepcopy(wb)
    export_workbook_bytes(wb, "twbx", "x")
    assert wb == before


@needs_hyper
def test_extract_from_the_store_goes_into_the_twbx(store_dir):
    from chartlane.exporter.service import export_workbook_bytes
    from chartlane.jobs.stores import extract_key, get_extract_store
    res = import_bytes(corpus_bytes("extract_sales.twbx"), "e.twbx", out_dir=str(store_dir / "imp"))
    wb = res["workbook"]
    ds = wb["datasources"][0]
    store = get_extract_store()
    tmp = store.tmp_path(extract_key(7))
    with open(ds["extract"]["parquet"], "rb") as src, open(tmp, "wb") as dst:
        dst.write(src.read())
    store.swap(extract_key(7), tmp)
    ds["extract"].pop("parquet"); ds["extract"]["storeKey"] = extract_key(7)           # what the saved workbook holds
    data, rep = export_workbook_bytes(wb, "twbx", "e")
    assert any(n.endswith(".hyper") for n in zipfile.ZipFile(io.BytesIO(data)).namelist())


def test_missing_store_file_is_reported_amber_not_a_crash():
    from chartlane.exporter.service import export_workbook_bytes
    wb = import_bytes(corpus_bytes("extract_sales.twb"), "e.twb")["workbook"]
    wb["datasources"][0]["extract"]["storeKey"] = "published-99"
    data, rep = export_workbook_bytes(wb, "twbx", "e")
    assert data[:2] == b"PK" and any(e["code"] == "extract_not_in_store" and e["status"] == "amber" for e in rep)
