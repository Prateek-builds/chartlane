# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Fixtures for the M14 tests: a synthetic Tableau site behind a fake REST server, and a real ChartLane server (dev mode, temp DB)."""
import os
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from .fake_tableau import make_fake_tableau

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"
BASE = "http://tableau.test"
SQLSERVER_TDS = b"""<?xml version='1.0' encoding='utf-8' ?>
<datasource formatted-name='sqlserver.1' inline='true' version='18.1' xmlns:user='http://www.tableausoftware.com/xml/user'>
  <connection class='sqlserver' dbname='wh' port='1433' server='mssql.example.internal' username='svc'>
    <relation name='facts' table='[dbo].[facts]' type='table' />
    <metadata-records><metadata-record class='column'><remote-name>amt</remote-name><local-name>[amt]</local-name><parent-name>[facts]</parent-name><ordinal>1</ordinal><local-type>real</local-type></metadata-record></metadata-records>
  </connection>
  <column datatype='real' name='[amt]' role='measure' type='quantitative' />
</datasource>
"""


def corpus(name):
    return (CORPUS / name).read_bytes()


def _views(wid, names_counts):
    return [{"id": "v-%s-%d" % (wid, i), "name": n, "viewUrlName": n.replace(" ", "").replace("(", "").replace(")", ""),
             "viewCount": c} for i, (n, c) in enumerate(names_counts, 1)]


def build_estate():
    caps = lambda **kw: kw  # noqa: E731
    wbs = [
        ("w1", "Retail Exasol", "RetailExasol", "p2", "u1", ["sales"], corpus("retail_exasol.twb"),
         [("Sales by Category", 120), ("Monthly Trend", 80), ("Crosstab", 60), ("Top Customers", 40), ("Running Total", 10),
          ("Dual Axis", 5), ("Groups and Bins", 2), ("Overview", 300)]),
        ("w2", "Trino Revenue", "TrinoRevenue", "p2", "u2", [], corpus("trino_customsql.twb"), [("Revenue by Product", 50), ("Share Table", 20)]),
        ("w3", "MySQL Orders", "MySQLOrders", "p3", "u1", [], corpus("mysql_orders.twb"), [("Orders by Status", 200)]),
        ("w4", "Relationships", "Relationships", "p3", "u2", [], corpus("unsupported_features.twb"),  # M13h: relationships/blends import amber now; keep one red workbook (unsupported connection, map, set action ...)
         [("Amount by Region", 15), ("Amount vs Target (blend)", 5)]),
        ("w5", "Published Consumer", "PublishedConsumer", "p1", "u1", [], corpus("published_consumer.twb"), [("Amount by Region", 70)]),
        ("w6", "Extract Sales", "ExtractSales", "p3", "u3", [], corpus("extract_sales.twbx"), [("Sales by Region", 30), ("Sales Dash", 10)]),
        ("w7", "Old Archive", "OldArchive", "p4", "u3", ["old"], corpus("mysql_orders.twb"), [("Orders by Status", 0)]),
        ("w8", "Broken", "Broken", "p3", "u3", [], b"this is not a workbook", [("X", 3)]),
    ]
    workbooks = [{"id": i, "name": n, "contentUrl": cu, "projectId": p, "ownerId": o, "tags": t, "size": str(len(c)),
                  "createdAt": "2024-01-01T00:00:00Z", "updatedAt": "2026-10-01T00:00:00Z", "content": c, "views": _views(i, v)}
                 for i, n, cu, p, o, t, c, v in wbs]
    return {
        "site": {"id": "site-1", "name": "Analytics", "contentUrl": "analytics"},
        "users": [{"id": "u1", "name": "alice", "fullName": "Alice A.", "siteRole": "Creator"},
                  {"id": "u2", "name": "bob", "fullName": "Bob B.", "siteRole": "Explorer"},
                  {"id": "u3", "name": "carol", "fullName": "Carol C.", "siteRole": "SiteAdministratorCreator"},
                  {"id": "u4", "name": "dave", "fullName": "Dave D.", "siteRole": "Viewer"}],
        "groups": [{"id": "g1", "name": "Analysts", "userIds": ["u1", "u2"]}, {"id": "g2", "name": "Finance", "userIds": ["u2", "u3"]}],
        "projects": [
            {"id": "p1", "name": "Finance", "description": "Finance reports", "ownerId": "u3", "contentPermissions": "ManagedByOwner"},
            {"id": "p2", "name": "Sales", "description": "", "parentId": "p1", "ownerId": "u1", "contentPermissions": "LockedToProject"},
            {"id": "p3", "name": "Ops", "description": "", "ownerId": "u3", "contentPermissions": "ManagedByOwner"},
            {"id": "p4", "name": "Archive", "description": "", "ownerId": "u3", "contentPermissions": "ManagedByOwner"}],
        "datasources": [
            {"id": "d1", "name": "Shared Sales", "contentUrl": "SharedSales", "projectId": "p1", "ownerId": "u1", "type": "sqlproxy",
             "isCertified": True, "tags": [], "createdAt": "2024-01-01T00:00:00Z", "updatedAt": "2026-10-01T00:00:00Z",
             "content": corpus("shared_source.tdsx")},
            {"id": "d2", "name": "Dead Source", "contentUrl": "DeadSource", "projectId": "p4", "ownerId": "u3", "type": "sqlserver",
             "isCertified": False, "tags": [], "createdAt": "2024-01-01T00:00:00Z", "updatedAt": "2026-10-01T00:00:00Z",
             "content": SQLSERVER_TDS}],
        "workbooks": workbooks,
        "permissions": {
            "projects:p1": [{"granteeType": "group", "granteeId": "g1", "capabilities": {"Read": "Allow", "Write": "Deny"}},
                            {"granteeType": "user", "granteeId": "u3", "capabilities": {"ProjectLeader": "Allow"}}],
            "workbooks:w1": [{"granteeType": "user", "granteeId": "u2", "capabilities": {"Read": "Allow", "Filter": "Allow"}},
                             {"granteeType": "user", "granteeId": "u99", "capabilities": {"Read": "Allow"}}],
            "workbooks:w5": [{"granteeType": "user", "granteeId": "u2", "capabilities": {"Read": "Allow"}}],
            "datasources:d1": [{"granteeType": "group", "granteeId": "g1", "capabilities": {"Read": "Allow", "Connect": "Allow"}}],
            "default:p1:workbooks": [{"granteeType": "group", "granteeId": "g1", "capabilities": {"Read": "Allow"}}],
        },
        "schedules": [
            {"id": "s1", "name": "Daily 05:00", "state": "Active", "priority": "50", "type": "Extract", "frequency": "Daily",
             "nextRunAt": "2026-11-23T05:00:00Z", "frequencyDetails": {"start": "05:00:00", "intervals": {"interval": []}}},
            {"id": "s2", "name": "Weekly Monday", "state": "Active", "priority": "50", "type": "Subscription", "frequency": "Weekly",
             "nextRunAt": "2026-11-23T07:00:00Z",
             "frequencyDetails": {"start": "07:00:00", "intervals": {"interval": [{"weekDay": "Monday"}]}}}],
        "extractTasks": [{"id": "t1", "type": "FullRefresh", "scheduleId": "s1", "datasourceId": "d1"},
                         {"id": "t2", "type": "IncrementalRefresh", "scheduleId": "s1", "workbookId": "w6"}],
        "subscriptions": [{"id": "sub1", "subject": "Weekly overview", "attachImage": False, "attachPdf": True, "message": "Hi",
                           "contentType": "View", "contentId": "v-w1-8", "scheduleId": "s2", "userId": "u1"}],
        "connections": {"d1": [{"id": "c1", "type": "exasol", "serverAddress": "exasol-prod.example.internal", "serverPort": "8563",
                                "userName": "svc_chartlane_test"}]},
        "viewData": {"v-w3-1": "status,SUM(amount)\nPaid,100\nRefunded,5.5\n"},
    }


@pytest.fixture
def source_site():
    return build_estate()


@pytest.fixture
def fake(source_site):
    return make_fake_tableau(source_site)


@pytest.fixture
def http(fake):
    """httpx client talking to the fake Tableau server in process."""
    return TestClient(fake, base_url=BASE)


@pytest.fixture
def tableau(http):
    from chartlane.migrate.tableau_rest import TableauClient
    c = TableauClient(http, page_size=3)   # small pages: pagination is exercised everywhere
    c.sign_in("migration-pat", "s3cret", "analytics")
    return c


@pytest.fixture
def chartlane(tmp_path, monkeypatch):
    """A real ChartLane server (dev mode, temp SQLite) and an httpx client signed in as the dev admin."""
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "chartlane.db"))
    monkeypatch.setenv("CHARTLANE_SECRET", "t" * 48)
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    from chartlane.app import app
    c = TestClient(app, headers={"X-ChartLane-Client": "web"})
    r = c.post("/api/server/auth/signin", json={"username": "admin", "password": "admin"})
    assert r.status_code == 200, r.text
    yield c
    bootstrap.reset_factories()


@pytest.fixture
def chartlane_client(chartlane):
    from chartlane.migrate.chartlane_api import ChartLaneClient
    return ChartLaneClient(chartlane)


@pytest.fixture
def ctx_factory(tableau, chartlane_client, tmp_path):
    from chartlane.migrate.analysis import analyze
    from chartlane.migrate.inventory import collect_inventory
    from chartlane.migrate.mover import MoveContext
    from chartlane.migrate.state import MigrationState
    from chartlane.migrate.waves import plan_waves
    inv = collect_inventory(tableau)
    analysis = analyze(tableau, inv, str(tmp_path / "an"))
    plan = plan_waves(inv, analysis)

    def make(**opts):
        options = {"dry_run": False, "overwrite": True, "create_users": False, "sync_group_members": True, "owner_policy": "map_or_admin"}
        options.update(opts)
        state = MigrationState(str(tmp_path / "state.json"))
        return MoveContext(tableau, chartlane_client, state, inv, analysis, options), plan["waves"][0]
    return make
