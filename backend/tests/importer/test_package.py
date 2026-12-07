# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import io
import zipfile

import pytest

from chartlane.importer.package import PackageError, load_package
from .conftest import corpus_bytes


def test_plain_twb_and_tds():
    p = load_package(corpus_bytes("mysql_orders.twb"), "mysql_orders.twb")
    assert (p.kind, p.name, p.files) == ("twb", "mysql_orders", {})
    assert p.xml.lstrip().startswith(b"<?xml") and b"<workbook" in p.xml
    t = load_package(corpus_bytes("shared_source.tds"), "shared_source.tds")
    assert t.kind == "tds" and b"<datasource" in t.xml


def test_twbx_has_xml_and_other_files():
    p = load_package(corpus_bytes("extract_sales.twbx"), "extract_sales.twbx")
    assert p.kind == "twbx" and p.name == "extract_sales"
    assert b"<workbook" in p.xml
    assert set(p.files) == {"Data/Extracts/sales_extract.hyper", "Image/logo.png"}
    assert p.files["Image/logo.png"][:4] == b"\x89PNG"


def test_tdsx():
    p = load_package(corpus_bytes("shared_source.tdsx"), "shared_source.tdsx")
    assert p.kind == "tdsx" and b"<datasource" in p.xml and p.files == {}


def _zip(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for k, v in entries.items():
            z.writestr(k, v)
    return buf.getvalue()


def test_zip_slip_and_absolute_paths_rejected():
    for bad in ("../evil.txt", "/abs.txt", "a/../../b.txt"):
        with pytest.raises(PackageError):
            load_package(_zip({"w.twb": "<workbook/>", bad: "x"}), "w.twbx")


def test_zip_without_workbook_rejected():
    with pytest.raises(PackageError):
        load_package(_zip({"readme.txt": "x"}), "w.twbx")


def test_not_a_zip_and_unknown_extension_rejected():
    with pytest.raises(PackageError):
        load_package(b"not a zip", "w.twbx")
    with pytest.raises(PackageError):
        load_package(b"<workbook/>", "w.xlsx")
    with pytest.raises(PackageError):
        load_package(b"", "w.twb")


def test_twbx_with_several_twb_picks_the_top_level_one():
    p = load_package(_zip({"deep/other.twb": "<workbook name='x'/>", "main.twb": "<workbook name='m'/>"}), "m.twbx")
    assert b"name='m'" in p.xml


def test_xml_external_entities_are_not_resolved():
    import json
    from chartlane.importer.convert import import_bytes
    xml = (b'<?xml version="1.0"?><!DOCTYPE w [<!ENTITY e SYSTEM "file:///etc/passwd">]>'
           b"<workbook><datasources><datasource caption='&e;' name='d'><connection class='mysql' dbname='x'/>"
           b"</datasource></datasources></workbook>")
    try:
        out = import_bytes(xml, "xxe.twb")
    except PackageError:
        return
    assert "root:" not in json.dumps(out)
