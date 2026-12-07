# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
from sqlalchemy import create_engine, text

from chartlane.migrate.repo_sql import READ_ONLY_SQL, assert_read_only, fetch_usage


def test_read_only_guard():
    for ok in ("SELECT 1", "  select a from b where c = :x", "WITH t AS (SELECT 1) SELECT * FROM t"):
        assert_read_only(ok)
    for bad in ("DELETE FROM a", "SELECT 1; DROP TABLE a", "UPDATE a SET b = 1", "INSERT INTO a VALUES (1)", "SELECT 1 -- x\n; SELECT 2",
                "CREATE TABLE a (b int)", "COPY a TO '/tmp/x'", "SELECT * FROM a; ", "", "GRANT ALL ON a TO b", "WITH t AS (DELETE FROM a RETURNING *) SELECT * FROM t"):
        with pytest.raises(ValueError):
            assert_read_only(bad)


def test_all_named_statements_are_read_only():
    assert READ_ONLY_SQL
    for name, sql in READ_ONLY_SQL.items():
        assert_read_only(sql)


def make_repo():
    e = create_engine("sqlite://")
    with e.begin() as c:
        for ddl in ("CREATE TABLE _sites (id INTEGER, url_namespace TEXT)",
                    "CREATE TABLE _workbooks (id INTEGER, name TEXT, repository_url TEXT, site_id INTEGER, project_id INTEGER, owner_id INTEGER)",
                    "CREATE TABLE _views (id INTEGER, name TEXT, workbook_id INTEGER)",
                    "CREATE TABLE _views_stats (view_id INTEGER, user_id INTEGER, nviews INTEGER, time TEXT)",
                    "CREATE TABLE _users (id INTEGER, name TEXT)"):
            c.execute(text(ddl))
        c.execute(text("INSERT INTO _sites VALUES (1, 'analytics'), (2, 'other')"))
        c.execute(text("INSERT INTO _workbooks VALUES (10, 'Retail', 'RetailExasol', 1, 1, 1), (11, 'Old', 'OldArchive', 1, 1, 1), (12, 'Z', 'Zed', 2, 1, 1)"))
        c.execute(text("INSERT INTO _views VALUES (100, 'A', 10), (101, 'B', 10), (102, 'C', 11), (103, 'D', 12)"))
        c.execute(text("INSERT INTO _views_stats VALUES (100, 1, 5, '2026-10-01'), (100, 2, 3, '2026-10-20'), (101, 1, 2, '2026-11-01'),"
                       " (102, 1, 9, '2025-01-01'), (103, 3, 4, '2026-11-02')"))
    return e


def test_fetch_usage_counts_views_users_last_viewed_since_a_date():
    u = fetch_usage(make_repo(), "2026-09-01")
    assert u["analytics/RetailExasol"] == {"views": 10, "users": 2, "lastViewed": "2026-11-01"}
    assert "analytics/OldArchive" not in u                      # only an old view: outside the window
    assert u["other/Zed"] == {"views": 4, "users": 1, "lastViewed": "2026-11-02"}
    assert fetch_usage(make_repo(), "2020-01-01")["analytics/OldArchive"]["views"] == 9

