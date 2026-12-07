# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M14: big packages are streamed to disk, and zip bombs are refused."""
from tests.importer.conftest import needs_hyper
import io
import os
import zipfile
from pathlib import Path

import pytest

from chartlane.importer.convert import import_bytes, import_path
from chartlane.importer.package import PackageError, load_package, load_package_path
from .conftest import corpus_bytes

import pytest as _pytest_hyper
from chartlane.importer import hyper as _hyper_mod

needs_hyper = _pytest_hyper.mark.skipif(
    not _hyper_mod.available(), reason="tableauhyperapi is not available on this platform (no linux/arm64 wheel)"
)


def make_zip(tmp_path, entries, name="x.twbx"):
    p = tmp_path / name
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
        for k, v in entries.items():
            z.writestr(k, v)
    return p


def test_large_members_are_spilled_to_disk_small_ones_stay_in_memory(tmp_path):
    big = os.urandom(3_000_000)
    p = make_zip(tmp_path, {"w.twb": "<workbook/>", "Image/a.png": b"png", "Data/Extracts/big.hyper": big})
    pkg = load_package_path(str(p), spill_dir=str(tmp_path / "spill"), spill_threshold=1_000_000)
    assert pkg.kind == "twbx" and pkg.name == "x" and b"<workbook" in pkg.xml
    assert pkg.files == {"Image/a.png": b"png"}
    assert list(pkg.spilled) == ["Data/Extracts/big.hyper"]
    assert Path(pkg.spilled["Data/Extracts/big.hyper"]).read_bytes() == big
    assert str(tmp_path / "spill") in pkg.spilled["Data/Extracts/big.hyper"]


def test_load_package_bytes_api_is_unchanged_and_has_empty_spilled():
    pkg = load_package(corpus_bytes("extract_sales.twbx"), "extract_sales.twbx")
    assert pkg.spilled == {} and "Data/Extracts/sales_extract.hyper" in pkg.files


def test_zip_slip_is_refused_when_spilling_too(tmp_path):
    p = make_zip(tmp_path, {"w.twb": "<workbook/>", "../evil.hyper": b"x" * 10})
    with pytest.raises(PackageError):
        load_package_path(str(p), spill_dir=str(tmp_path / "s"), spill_threshold=1)


def test_size_and_entry_caps(tmp_path):
    p = make_zip(tmp_path, {"w.twb": "<workbook/>", "a.bin": b"0" * 5000, "b.bin": b"0" * 5000})
    with pytest.raises(PackageError) as e:
        load_package_path(str(p), spill_dir=str(tmp_path / "s"), max_total=8000)
    assert "too large" in str(e.value).lower()
    with pytest.raises(PackageError) as e:
        load_package_path(str(p), spill_dir=str(tmp_path / "s"), max_entries=2)
    assert "entries" in str(e.value).lower()
    with pytest.raises(PackageError):
        load_package(p.read_bytes(), "x.twbx", max_total=8000)
    load_package_path(str(p), spill_dir=str(tmp_path / "s"))          # defaults are generous


def test_declared_size_lies_are_caught_while_reading(tmp_path):
    """A zip bomb: tiny on disk, huge when inflated. The cap applies to bytes actually read, not only the header."""
    p = make_zip(tmp_path, {"w.twb": "<workbook/>", "bomb.bin": b"\0" * 30_000_000})
    assert p.stat().st_size < 200_000
    with pytest.raises(PackageError):
        load_package_path(str(p), spill_dir=str(tmp_path / "s"), max_total=10_000_000)


@needs_hyper
def test_import_path_equals_import_bytes_and_streams_the_hyper(tmp_path):
    pytest.importorskip("tableauhyperapi")          # needs Tableau's Hyper API
    name = "extract_sales.twbx"
    path = tmp_path / name
    path.write_bytes(corpus_bytes(name))
    streamed = import_path(str(path), out_dir=str(tmp_path / "o1"), spill_threshold=1)       # everything spills
    plain = import_bytes(corpus_bytes(name), name, out_dir=str(tmp_path / "o2"))
    ds1, ds2 = streamed["workbook"]["datasources"][0], plain["workbook"]["datasources"][0]
    assert ds1["extract"]["tables"][0]["rows"] == 3 and ds1["extract"]["parquet"] and os.path.exists(ds1["extract"]["parquet"])
    assert ds1["extract"]["tables"] == ds2["extract"]["tables"]
    assert streamed["report"]["status"] == plain["report"]["status"] and streamed["report"]["counts"] == plain["report"]["counts"]
    assert not any(p.endswith(".hyper") for p in streamed["assets"].values())


@needs_hyper
def test_api_upload_goes_through_a_temp_file(tmp_path, monkeypatch):
    pytest.importorskip("tableauhyperapi")          # needs Tableau's Hyper API
    from fastapi.testclient import TestClient
    from chartlane.app import app
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    r = TestClient(app, headers={"X-ChartLane-Client": "web"}).post(
        "/api/import", files={"file": ("extract_sales.twbx", corpus_bytes("extract_sales.twbx"))})
    assert r.status_code == 200 and r.json()["workbooks"][0]["datasources"][0]["extract"]["tables"][0]["rows"] == 3
