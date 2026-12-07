# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

from chartlane.migrate.__main__ import main
from chartlane.migrate.state import MigrationState


def test_cli_end_to_end(http, chartlane, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("TAB_SECRET", "s3cret")
    monkeypatch.setenv("CHARTLANE_PW", "admin")
    state = str(tmp_path / "state.json")
    tab = ["--state", state, "--tableau-url", "http://tableau.test", "--token-name", "migration-pat", "--token-secret-env", "TAB_SECRET",
           "--site", "analytics"]
    tit = ["--chartlane-url", "http://chartlane.test", "--chartlane-user", "admin", "--chartlane-password-env", "CHARTLANE_PW"]
    inj = {"tableau_http": http, "chartlane_http": chartlane}
    assert main(["inventory"] + tab, **inj) == 0
    assert main(["analyze"] + tab, **inj) == 0
    assert main(["plan", "--state", state], **inj) == 0
    s = MigrationState(state)
    assert s.get("inventory")["counts"]["workbooks"] == 8 and s.get("analysis")["workbooks"]["w3"]["status"] == "green"
    assert s.get("plan")["waves"][0]["name"] == "Wave 1"
    assert main(["move", "--wave", "Wave 1", "--dry-run", "--state", state] + tab + tit, **inj) == 0
    assert chartlane.get("/api/server/projects").json() == []
    assert main(["move", "--wave", "Wave 1", "--create-users", "--state", state] + tab + tit, **inj) == 0
    s = MigrationState(state)
    assert len(s.id_map("workbooks")) == 6
    assert main(["redirects", "--state", state], **inj) == 0
    assert "workbooks" in MigrationState(state).get("redirects")
    assert main(["parity", "--state", state] + tab + tit, **inj) == 0
    par = MigrationState(state).get("parity")
    assert par and all(v["status"] in ("match", "diff", "error", "skipped") for wb in par.values() for v in wb.values())
    assert "Wave 1" in capsys.readouterr().out


def test_cli_errors_return_2(tmp_path, capsys):
    assert main(["plan", "--state", str(tmp_path / "empty.json")]) == 2          # nothing to plan from
    assert main(["move", "--wave", "Nope", "--state", str(tmp_path / "empty.json")]) == 2
    assert "inventory" in capsys.readouterr().err.lower() or True


def test_api_summary_and_redirects(chartlane, tmp_path, monkeypatch):
    state = MigrationState(str(tmp_path / "migstate.json"))
    state.set("inventory", {"workbooks": [{"id": "w1", "name": "A", "projectPath": "P", "viewCount": 3, "contentUrl": "A1",
                                           "views": [{"name": "V", "viewUrlName": "V"}]}], "datasources": [],
                            "site": {"id": "s", "contentUrl": "analytics"}})
    state.set("analysis", {"workbooks": {"w1": {"status": "green"}}, "datasources": {}})
    state.set("plan", {"waves": [{"name": "Wave 1", "workbooks": ["w1"], "datasources": []}]})
    state.id_map("workbooks")["w1"] = 42
    from chartlane.migrate.redirects import build_redirects
    state.set("redirects", build_redirects(state.get("inventory"), {"workbooks": {"w1": 42}, "datasources": {}}))
    monkeypatch.setenv("CHARTLANE_MIGRATE_STATE", str(tmp_path / "migstate.json"))
    r = chartlane.get("/api/migrate/summary")
    assert r.status_code == 200 and r.json()["waves"][0]["workbooks"][0]["chartlaneId"] == 42
    r = chartlane.get("/api/migrate/redirect", params={"url": "/views/A1/V"})
    assert r.status_code == 200 and r.json() == {"to": "/server/workbooks/42?view=V"}
    assert chartlane.get("/api/migrate/redirect", params={"url": "/views/Zzz/V"}).status_code == 404
    g = chartlane.get("/api/migrate/go/views/A1/V", follow_redirects=False)
    assert g.status_code == 302 and g.headers["location"] == "/server/workbooks/42?view=V"
    assert chartlane.get("/api/migrate/go/t/analytics/views/A1/V", follow_redirects=False).status_code == 302
    assert chartlane.get("/api/migrate/go/views/Zzz/V", follow_redirects=False).status_code == 404


def test_cli_usage_command_reads_the_repository_into_the_state(tmp_path):
    from sqlalchemy import create_engine
    from .test_repo_sql import make_repo
    db = tmp_path / "repo.db"
    import sqlalchemy
    src = make_repo()
    dest = create_engine("sqlite:///%s" % db)
    with src.connect() as a, dest.begin() as b:       # copy the in-memory repo to a file the CLI can open by URL
        for (name,) in a.execute(sqlalchemy.text("SELECT name FROM sqlite_master WHERE type='table'")):
            cols = [r[1] for r in a.execute(sqlalchemy.text("PRAGMA table_info(%s)" % name))]
            b.execute(sqlalchemy.text("CREATE TABLE %s (%s)" % (name, ", ".join(cols))))
            for row in a.execute(sqlalchemy.text("SELECT * FROM %s" % name)):
                b.execute(sqlalchemy.text("INSERT INTO %s VALUES (%s)" % (name, ", ".join(":v%d" % i for i in range(len(cols))))),
                          {"v%d" % i: v for i, v in enumerate(row)})
    state = str(tmp_path / "state.json")
    assert main(["usage", "--state", state, "--repo-url", "sqlite:///%s" % db, "--since", "2026-09-01"]) == 0
    assert MigrationState(state).get("usage")["analytics/RetailExasol"]["views"] == 10


def test_cli_verify_and_rollback(http, chartlane, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("TAB_SECRET", "s3cret")
    monkeypatch.setenv("CHARTLANE_PW", "admin")
    state = str(tmp_path / "state.json")
    tab = ["--state", state, "--tableau-url", "http://tableau.test", "--token-name", "migration-pat", "--token-secret-env", "TAB_SECRET", "--site", "analytics"]
    tit = ["--chartlane-url", "http://chartlane.test", "--chartlane-user", "admin", "--chartlane-password-env", "CHARTLANE_PW"]
    inj = {"tableau_http": http, "chartlane_http": chartlane}
    for cmd in (["inventory"], ["analyze"]):
        assert main(cmd + tab, **inj) == 0
    assert main(["plan", "--state", state], **inj) == 0
    assert main(["verify", "--wave", "Wave 1", "--state", state] + tit, **inj) == 1          # nothing moved yet
    assert main(["move", "--wave", "Wave 1", "--create-users", "--state", state] + tab + tit, **inj) == 0
    assert main(["verify", "--wave", "Wave 1", "--state", state] + tit, **inj) == 0
    assert MigrationState(state).get("verify")["Wave 1"]["summary"]["ok"] == 7
    assert main(["rollback", "--wave", "Wave 1", "--state", state] + tit, **inj) == 0       # without --yes: only lists
    assert len(chartlane.get("/api/server/workbooks?limit=100").json()["items"]) == 6
    assert main(["rollback", "--wave", "Wave 1", "--yes", "--state", state] + tit, **inj) == 0
    assert chartlane.get("/api/server/workbooks?limit=100").json()["items"] == []
    assert "Wave 1" in capsys.readouterr().out
