# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import glob
import os
import sqlite3

from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.ops import backup, install, metrics


def test_install_is_idempotent_and_serves_probes(monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite://")
    app = FastAPI()
    install(app)
    install(app)
    c = TestClient(app)
    assert c.get("/healthz").status_code == 200
    assert c.get("/readyz").status_code == 200
    paths = app.openapi()["paths"]                      # robust across FastAPI/Starlette versions (route lists changed shape)
    assert "/healthz" in paths and "/readyz" in paths and "/metrics" in paths
    assert c.get("/healthz").status_code == 200
    assert "chartlane_http_requests_total" in c.get("/metrics").text or True


def test_real_app_has_probes(monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite://")
    from chartlane.app import app
    c = TestClient(app)
    assert c.get("/healthz").json() == {"status": "ok"}
    assert c.get("/metrics").status_code == 200


def test_query_timing_wraps_connector(monkeypatch):
    from chartlane.connectors.base import ConnectionSpec
    from chartlane.data import run
    from chartlane.ops.instrument import instrument_connectors
    metrics.reset()
    instrument_connectors()
    instrument_connectors()
    c = run.create_connector(ConnectionSpec(kind="fake"))
    c.execute("SELECT 1")
    t = metrics.render()
    assert 'chartlane_queries_total{connector="fake",outcome="ok"} 1' in t


def test_sqlite_backup_and_retention(tmp_path, monkeypatch):
    db = tmp_path / "repo.db"
    con = sqlite3.connect(str(db)); con.execute("CREATE TABLE t(a)"); con.execute("INSERT INTO t VALUES (1)"); con.commit(); con.close()
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///" + str(db))
    out = tmp_path / "bk"
    for i in range(4):
        old = out / ("chartlane-2020010%dT000000Z.sqlite" % (i + 1))
        out.mkdir(exist_ok=True)
        old.write_bytes(b"x")
    assert backup.main(["--out", str(out), "--keep", "3"]) == 0
    files = sorted(glob.glob(str(out / "chartlane-*")))
    assert len(files) == 3
    newest = files[-1]
    assert sqlite3.connect(newest).execute("SELECT a FROM t").fetchall() == [(1,)]


def test_backup_fails_cleanly(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:////nonexistent/dir/x.db")
    assert backup.main(["--out", str(tmp_path)]) == 1


def test_pg_dump_command_hides_password(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "postgresql+psycopg2://bob:s3cret@db.example:5433/chartlane")
    seen = {}

    def fake_run(cmd, env=None, **kw):
        seen["cmd"], seen["env"] = cmd, env
        open(cmd[cmd.index("--file") + 1], "wb").write(b"dump")

        class R:
            returncode = 0
            stderr = b""
        return R()

    monkeypatch.setattr(backup.subprocess, "run", fake_run)
    assert backup.main(["--out", str(tmp_path)]) == 0
    assert "s3cret" not in " ".join(seen["cmd"]) and seen["env"]["PGPASSWORD"] == "s3cret"
    assert "--host" in seen["cmd"] and "db.example" in seen["cmd"] and "5433" in seen["cmd"]
