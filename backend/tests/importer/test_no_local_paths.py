# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-5: imported workbooks must not store or return local temp paths."""
import re

from tests.server.conftest import api, db  # noqa: F401  (fixtures)
from chartlane.importer.paths import strip_local_paths
from tests.importer.conftest import corpus_bytes, needs_hyper

ABS = re.compile(r"(?:^|[\s'\"])(?:/(?:var|tmp|private|Users|home|opt|data|mnt)/|[A-Za-z]:\\)")


def leaks(obj, path="$"):
    found = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            found += leaks(v, path + "." + str(k))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            found += leaks(v, "%s[%d]" % (path, i))
    elif isinstance(obj, str) and ABS.search(obj):
        found.append((path, obj))
    return found


def test_strip_local_paths_removes_absolute_extract_paths_and_keeps_relative_ones():
    wb = {"datasources": [{"extract": {"hyper": "Data/x.hyper", "parquet": "/tmp/a/b.parquet", "tables": [{"name": "E", "rows": 3}]}},
                          {"extract": {"hyper": "/Users/x/y.hyper", "parquet": None, "tables": []}}, {"extract": None}, {}]}
    out = strip_local_paths(wb)
    assert out is wb
    d0, d1 = wb["datasources"][0]["extract"], wb["datasources"][1]["extract"]
    assert d0["parquet"] is None and d0["hyper"] == "Data/x.hyper" and d0["tables"] == [{"name": "E", "rows": 3}]
    assert d1["hyper"] == "y.hyper" and not leaks(wb)


def up(api, fname, pid, **form):
    data = {"projectId": str(pid), "commit": "1"}
    data.update({k: str(v) for k, v in form.items()})
    return api.as_("admin").post("/api/server/workbooks/import", files={"file": (fname, corpus_bytes(fname))}, data=data)


def test_saved_live_workbook_has_no_local_paths(api):
    pid = api.project("P")
    j = up(api, "mysql_orders.twb", pid).json()
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    assert not leaks(content) and not leaks(j["report"])


@needs_hyper
def test_saved_extract_workbook_carries_only_the_store_key(api):
    pid = api.project("P")
    j = up(api, "extract_sales.twbx", pid).json()
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    ds = content["datasources"][0]
    assert not leaks(content) and not leaks(j["report"]) and not leaks(j["workbook"])
    assert ds["extract"].get("parquet") in (None, "") and ds["extract"]["storeKey"] == "published-%d" % ds["published"]["id"]


@needs_hyper
def test_legacy_import_route_returns_no_local_paths(api):
    r = api.as_("admin").post("/api/import", files={"file": ("extract_sales.twbx", corpus_bytes("extract_sales.twbx"))})
    assert r.status_code == 200
    j = r.json()
    assert not leaks(j), leaks(j)
    assert j["workbooks"][0]["datasources"][0]["extract"]["tables"][0]["rows"] == 3


def test_legacy_import_route_live_file_has_no_local_paths(api):
    j = api.as_("admin").post("/api/import", files={"file": ("mysql_orders.twb", corpus_bytes("mysql_orders.twb"))}).json()
    assert not leaks(j)
