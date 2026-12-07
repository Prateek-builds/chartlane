# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.importer import hyper
from chartlane.importer.package import load_package
from .conftest import corpus_bytes

pq = pytest.importorskip("pyarrow.parquet")


def hyper_bytes():
    p = load_package(corpus_bytes("extract_sales.twbx"), "extract_sales.twbx")
    return p.files["Data/Extracts/sales_extract.hyper"]


def test_extract_to_parquet(tmp_path):
    try:
        hyper._load_api()
    except hyper.HyperUnavailable:
        pytest.skip("no tableauhyperapi on this platform")
    res = hyper.extract_to_parquet(hyper_bytes(), str(tmp_path), "sales")
    assert res["tables"][0]["name"] == "Extract" and res["tables"][0]["rows"] == 3
    assert [c["name"] for c in res["tables"][0]["columns"]] == ["Region", "Sales"]
    t = pq.read_table(res["parquet"]).to_pydict()
    assert sorted(t["Region"]) == ["East", "North", "West"] and sorted(t["Sales"]) == [75.25, 100.0, 250.5]
    assert res["parquet"].startswith(str(tmp_path)) and res["parquet"].endswith(".parquet")


def test_unavailable_api_raises_hyper_unavailable(tmp_path, monkeypatch):
    def boom():
        raise hyper.HyperUnavailable("tableauhyperapi is not installed")
    monkeypatch.setattr(hyper, "_load_api", boom)
    with pytest.raises(hyper.HyperUnavailable) as e:
        hyper.extract_to_parquet(b"x", str(tmp_path), "s")
    assert "not installed" in str(e.value)


def test_garbage_bytes_raise_hyper_unavailable_or_value_error(tmp_path):
    try:
        hyper._load_api()
    except hyper.HyperUnavailable:
        pytest.skip("no tableauhyperapi")
    with pytest.raises((hyper.HyperUnavailable, ValueError)):
        hyper.extract_to_parquet(b"HyPe-placeholder", str(tmp_path), "s")


def test_tde_or_garbage_bytes_raise_value_error_not_a_hyper_exception(tmp_path):
    from chartlane.importer.package import load_package
    pkg = load_package(corpus_bytes_real("TABLEAU_10_TWBX.twbx"), "TABLEAU_10_TWBX.twbx")
    tde = [v for k, v in pkg.files.items() if k.endswith(".tde")][0]
    try:
        hyper._load_api()
    except hyper.HyperUnavailable:
        pytest.skip("no tableauhyperapi")
    with pytest.raises((hyper.HyperUnavailable, ValueError)):
        hyper.extract_to_parquet(tde, str(tmp_path), "x")


def corpus_bytes_real(name):
    from .conftest import real_bytes
    return real_bytes(name)
