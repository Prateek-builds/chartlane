# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 rem-m14-s24: old Tableau links. Fragment links (#/views/...) never reach a server, so the old host serves a tiny page/script that asks
the redirect API; path links are rewritten by nginx to /api/migrate/go."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    from chartlane.app import app
    return TestClient(app)


def test_old_link_page_and_script_are_public(client):
    page = client.get("/api/migrate/old-link")
    assert page.status_code == 200 and "text/html" in page.headers["content-type"]
    assert "/api/migrate/redirect" in page.text and "location.hash" in page.text and "<script" in page.text
    js = client.get("/api/migrate/old-link.js")
    assert js.status_code == 200 and "javascript" in js.headers["content-type"] and "function chartlaneOldLink" in js.text


def test_nginx_rewrites_path_links_to_the_migration_router():
    conf = (ROOT / "deploy" / "docker" / "nginx.conf.template").read_text()
    assert "location ~ ^/(views|t|authoring)/" in conf and "/api/migrate/go$request_uri" in conf


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_script_logic_runs_in_node(client, tmp_path):
    (tmp_path / "old.js").write_text(client.get("/api/migrate/old-link.js").text)
    runner = tmp_path / "run.js"
    runner.write_text("""
const vm = require('vm'), fs = require('fs');
const ctx = {}; vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), ctx);
async function run(loc, answer) {
  const calls = []; let replaced = null;
  const fetchFn = async (url) => { calls.push(url); return answer; };
  const ok = await ctx.chartlaneOldLink({ hash: loc.hash || '', pathname: loc.pathname || '/', search: loc.search || '', replace: (u) => { replaced = u; } }, fetchFn, loc.base || '');
  return { ok, calls, replaced };
}
(async () => {
  const hit = { ok: true, status: 200, json: async () => ({ to: '/server/workbooks/42?view=V' }) };
  const miss = { ok: false, status: 404, json: async () => ({ detail: 'unknown' }) };
  const out = [
    await run({ hash: '#/views/A1/V?:iid=1' }, hit),
    await run({ pathname: '/views/A1/V', search: '?:iid=2' }, hit),
    await run({ hash: '#/site/analytics/views/A1/V', base: 'https://chartlane.example.com' }, hit),
    await run({ hash: '#/views/Zzz/V' }, miss),
  ];
  console.log(JSON.stringify(out));
})();
""")
    res = subprocess.run(["node", str(runner), str(tmp_path / "old.js")], capture_output=True, text=True, timeout=60)
    assert res.returncode == 0, res.stderr
    a, b, c, d = json.loads(res.stdout)
    assert a["ok"] is True and a["replaced"] == "/server/workbooks/42?view=V"
    assert a["calls"] == ["/api/migrate/redirect?url=" + "%2Fviews%2FA1%2FV%3F%3Aiid%3D1"]
    assert b["calls"] == ["/api/migrate/redirect?url=" + "%2Fviews%2FA1%2FV%3F%3Aiid%3D2"] and b["replaced"] == "/server/workbooks/42?view=V"
    assert c["calls"][0].startswith("https://chartlane.example.com/api/migrate/redirect?url=") and c["replaced"] == "https://chartlane.example.com/server/workbooks/42?view=V"
    assert d["ok"] is False and d["replaced"] is None
