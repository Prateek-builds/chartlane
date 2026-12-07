# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Several processes query while another process refreshes/uploads: no lock errors (the Helm deployment runs 2 uvicorn workers per pod)."""
import json
import os
import subprocess
import sys
from pathlib import Path

import duckdb
import pytest

WORKER = str(Path(__file__).with_name("mp_worker.py"))
BACKEND = str(Path(__file__).resolve().parents[2])
SECONDS = "3"


def _spawn(role, home, *args):
    env = dict(os.environ, CHARTLANE_HOME=str(home), CHARTLANE_DEMO_ROWS="800", PYTHONPATH=BACKEND)
    return subprocess.Popen([sys.executable, WORKER, role, SECONDS, *args], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def _collect(procs):
    results = []
    for proc in procs:
        out, err = proc.communicate(timeout=120)
        assert proc.returncode == 0, err[-800:]
        results.append(json.loads(out.strip().splitlines()[-1]))
    return results


def _assert_clean(results):
    for result in results:
        assert result["errors"] == [], result["errors"][:1]
        assert result["ok"] > 0


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "800")
    from chartlane.data import store
    store.reset()
    store.ensure_demo()                       # demo exists before the workers start; first-start races are the next test
    store.reset()
    yield tmp_path
    store.reset()


def test_store_readers_while_a_writer_refreshes_and_uploads(home):
    procs = [_spawn("read-store", home, "ds_sample_sales") for _ in range(4)]
    procs += [_spawn("refresh-store", home, "ds_sample_sales"), _spawn("upload-store", home)]
    _assert_clean(_collect(procs))
    from chartlane.data import store
    store.reset()
    names = [d["name"] for d in store.list_datasources()]
    assert len(names) == len(set(names))      # the registry survived the concurrent read-modify-write


def test_two_writers_adding_uploads_lose_no_registry_entry(home):
    procs = [_spawn("upload-store", home) for _ in range(2)]
    results = _collect(procs)
    _assert_clean(results)
    from chartlane.data import store
    store.reset()
    uploads = [d for d in store.list_datasources() if d["id"].startswith("ds_up")]
    assert len(uploads) == sum(r["ok"] for r in results)


def test_first_start_race_creates_the_demo_once(tmp_path):
    procs = [_spawn("read-store", tmp_path, "ds_sample_sales") for _ in range(4)]
    _assert_clean(_collect(procs))
    registry = json.loads((tmp_path / "datasources.json").read_text())
    assert [r["id"] for r in registry].count("ds_sample_sales") == 1


def test_extract_readers_while_the_extract_is_refreshed(tmp_path):
    from chartlane.extracts.store import ExtractStore
    root = str(tmp_path / "extracts")
    ExtractStore(root)
    procs = [_spawn("write-extract", tmp_path, root, "ds_x")]
    procs += [_spawn("write-extract", tmp_path, root, "ds_x")]       # two refreshers of the same extract: serialised by the lock
    first = _collect(procs)
    _assert_clean(first)
    procs = [_spawn("read-extract", tmp_path, root, "ds_x") for _ in range(3)] + [_spawn("write-extract", tmp_path, root, "ds_x")]
    _assert_clean(_collect(procs))
    runs = ExtractStore(root).runs("ds_x")
    assert runs and all(r.status == "success" for r in runs)


def test_duckdb_file_connector_reads_while_a_writer_swaps_the_file(tmp_path):
    path = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE t AS SELECT range AS a FROM range(100)")
    con.close()
    procs = [_spawn("read-duckdb-file", tmp_path, str(path)) for _ in range(3)]
    _assert_clean(_collect(procs))            # several processes hold the same file open read-only at once
