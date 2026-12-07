# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""I1: the official Tableau Server Client (tableauserverclient) against ChartLane's REST API over real HTTP.

Needs Python >= 3.10 (TSC does); skipped on older interpreters. Runs a real uvicorn server on a free port with a temp database.
"""
import os
import socket
import threading
import time
from pathlib import Path

import pytest

try:
    import tableauserverclient as TSC
except Exception as exc:      # ImportError, or the TypeError raised by TSC's type syntax on Python 3.9
    pytest.skip("tableauserverclient is not usable here (needs Python >= 3.10): %s" % str(exc)[:60], allow_module_level=True)

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"


@pytest.fixture
def server(tmp_path, monkeypatch):
    import uvicorn
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "t.db"))
    monkeypatch.setenv("CHARTLANE_SECRET", "t" * 48)
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    from chartlane.app import app
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.1)
    yield "http://127.0.0.1:%d" % port
    srv.should_exit = True
    t.join(10)
    bootstrap.reset_factories()


def signed_in(url, name="admin", password="admin"):
    s = TSC.Server(url, use_server_version=True)
    s.add_http_options({"timeout": 30})
    s.auth.sign_in(TSC.TableauAuth(name, password, site_id=""))
    return s


def test_sign_in_server_info_and_lists(server):
    s = signed_in(server)
    assert s.version and s.site_id
    projects, pag = s.projects.get()
    assert pag.total_available >= 0
    users, _ = s.users.get()
    assert "admin" in [u.name for u in users]
    groups, _ = s.groups.get()
    assert any(g.name for g in groups)
    s.auth.sign_out()


def test_publish_list_filter_sort_update_delete_workbook(server):
    s = signed_in(server)
    project = s.projects.create(TSC.ProjectItem("Finance"))
    wb = TSC.WorkbookItem(project.id, name="Joins")
    published = s.workbooks.publish(wb, str(CORPUS / "postgres_join.twb"), TSC.Server.PublishMode.CreateNew)
    assert published.id and published.name == "Joins"
    opts = TSC.RequestOptions(pagesize=10)
    opts.filter.add(TSC.Filter(TSC.RequestOptions.Field.Name, TSC.RequestOptions.Operator.Equals, "Joins"))
    opts.sort.add(TSC.Sort(TSC.RequestOptions.Field.Name, TSC.RequestOptions.Direction.Asc))
    found, pag = s.workbooks.get(opts)
    assert [w.name for w in found] == ["Joins"] and pag.total_available == 1
    got = s.workbooks.get_by_id(published.id)
    s.workbooks.populate_views(got)
    assert got.views
    got.name = "Joins renamed"
    updated = s.workbooks.update(got)
    assert updated.name == "Joins renamed"
    s.workbooks.delete(published.id)
    assert s.workbooks.get()[1].total_available == 0


def test_users_groups_permissions_and_personal_access_token(server):
    s = signed_in(server)
    g = s.groups.create(TSC.GroupItem("analysts2"))
    assert g.id
    u = s.users.add(TSC.UserItem("tscuser", "Viewer"))
    assert u.id
    s.groups.add_user(g, u.id)
    s.groups.populate_users(g)
    assert [x.name for x in g.users] == ["tscuser"]
    project = s.projects.create(TSC.ProjectItem("Perm"))
    s.projects.populate_permissions(project)
    assert isinstance(project.permissions, list)
    s.auth.sign_out()
    from fastapi.testclient import TestClient  # noqa: F401  (PAT creation goes through our own endpoint, TSC has no create-PAT call)
    import requests
    tok = requests.post(server + "/api/3.22/auth/signin", json={"credentials": {"name": "admin", "password": "admin", "site": {"contentUrl": ""}}}, headers={"Accept": "application/json"}).json()["credentials"]
    h = {"X-Tableau-Auth": tok["token"], "Accept": "application/json"}
    created = requests.post("%s/api/3.22/sites/%s/users/%s/personalAccessTokens" % (server, tok["site"]["id"], tok["user"]["id"]), json={"personalAccessToken": {"name": "tsc"}}, headers=h).json()
    secret = created["personalAccessToken"]["secret"]
    s2 = TSC.Server(server, use_server_version=True)
    s2.auth.sign_in(TSC.PersonalAccessTokenAuth("tsc", secret, site_id=""))
    assert s2.projects.get()[1].total_available >= 1
    s2.auth.sign_out()
