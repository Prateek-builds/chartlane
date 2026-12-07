# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared helpers for the importer tests (hand-written expectations)."""
from functools import lru_cache
from pathlib import Path

import pytest
from lxml import etree

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"
FLAGSHIP = "retail_exasol.twb"
ALL_FILES = ["retail_exasol.twb", "trino_customsql.twb", "mysql_orders.twb", "postgres_join.twb",
             "relationships_blend.twb", "unsupported_features.twb", "published_consumer.twb",
             "extract_sales.twb", "extract_sales.twbx", "shared_source.tds", "shared_source.tdsx"]


def corpus_bytes(name):
    return (CORPUS / name).read_bytes()


REAL = CORPUS / "real"
REAL_FILES = ["datasource_test.twb", "ephemeral_field.twb", "filtering.twb", "multiple_connections.twb", "shapes_test.twb",
              "unicode.tds", "TABLEAU_10_TWBX.twbx", "Cache.twbx"]
REAL_PRESENT = all((REAL / n).exists() for n in REAL_FILES)
SKIP_REAL = "Tableau's public sample files are not fetched (python3 tools/fetch_real_samples.py)"


def real_bytes(name):
    """Bytes of one of Tableau's public sample files; skips the test when it has not been fetched."""
    if not (REAL / name).exists():
        pytest.skip(SKIP_REAL)
    return (REAL / name).read_bytes()


def _source_path(name):
    if name in REAL_FILES:
        if not (REAL / name).exists():
            pytest.skip(SKIP_REAL)
        return REAL / name
    return CORPUS / name


@lru_cache(maxsize=None)
def corpus_root_cached(name):
    from chartlane.importer.convert import parse_xml
    from chartlane.importer.package import load_package
    path = _source_path(name)
    return parse_xml(load_package(path.read_bytes(), name).xml)


def corpus_root(name):
    return corpus_root_cached(name)


def ds_el(root, internal):
    """The <datasource> element with this internal name (or the root itself for a .tds)."""
    if root.tag == "datasource":
        return root
    for el in root.iterfind("./datasources/datasource"):
        if el.get("name") == internal:
            return el
    raise KeyError(internal)


def sheet_el(root, name):
    for el in root.iterfind("./worksheets/worksheet"):
        if el.get("name") == name:
            return el
    raise KeyError(name)


def dash_el(root, name):
    for el in root.iterfind("./dashboards/dashboard"):
        if el.get("name") == name:
            return el
    raise KeyError(name)


def new_report(name="t.twb"):
    from chartlane.importer.report import Report
    return Report(name, name.rsplit(".", 1)[-1])


def codes(report, status=None, kind=None):
    return [e["code"] for e in report.entries
            if e.get("code") and (status is None or e["status"] == status) and (kind is None or e["kind"] == kind)]


@lru_cache(maxsize=None)
def _imported(name, out):
    from chartlane.importer.convert import import_bytes
    path = _source_path(name)
    return import_bytes(path.read_bytes(), name, out_dir=out)


@pytest.fixture(scope="session")
def out_root(tmp_path_factory):
    return str(tmp_path_factory.mktemp("import_out"))


@pytest.fixture
def imported(out_root):
    def get(name):
        return _imported(name, out_root)
    return get


def _hyper_ok():
    from chartlane.importer import hyper
    return hyper.available()


needs_hyper = pytest.mark.skipif(not _hyper_ok(), reason="tableauhyperapi is not available on this platform (e.g. linux/arm64)")
