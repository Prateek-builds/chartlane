# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-server-7: a busy or restarting database must never sign a valid session out.

Before, `verify_token` turned every exception (a locked SQLite file, a half-migrated database) into "invalid token", the API
answered 401 "Not signed in" and the web app dropped the user back on the sign-in page.
"""
import sqlite3
import threading
import time

import pytest
from sqlalchemy.exc import OperationalError

from chartlane.server import security


def _locked(*_args, **_kwargs):
    raise OperationalError("SELECT 1", {}, sqlite3.OperationalError("database is locked"))


def test_a_locked_database_answers_503_not_401(api, monkeypatch):
    c = api.as_("carol")
    assert c.get("/api/server/auth/me").status_code == 200
    with monkeypatch.context() as locked:
        locked.setattr(security, "select", _locked)
        r = c.get("/api/server/auth/me")
        assert r.status_code == 503 and "try again" in r.json()["detail"]
        assert c.get("/api/server/workbooks").status_code == 503
    # The cookie was never revoked: the very same session works again as soon as the database answers.
    assert c.get("/api/server/auth/me").status_code == 200


def test_a_bad_or_unknown_token_is_still_401(api):
    c = api.anon()
    c.cookies.set("chartlane_session", "not-a-token")
    r = c.get("/api/server/auth/me")
    assert r.status_code == 401 and r.json()["detail"] == "Not signed in"


def test_existing_routes_say_503_too(api, monkeypatch):
    c = api.as_("carol")
    monkeypatch.setattr(security, "select", _locked)
    r = c.post("/api/query/cancel", json={"query_id": "q1"})
    assert r.status_code == 503


def test_verify_token_raises_instead_of_returning_none(api, monkeypatch):
    from chartlane.server.config import get_settings
    from chartlane.server.errors import ServiceUnavailable

    c = api.as_("carol")
    token = c.cookies.get("chartlane_session")
    monkeypatch.setattr(security, "select", _locked)
    with api.factory() as db, pytest.raises(ServiceUnavailable):
        security.verify_token(db, token, get_settings())


def test_sqlite_runs_in_wal_mode_with_a_long_busy_timeout(api):
    with api.factory() as db:
        assert db.execute(__import__("sqlalchemy").text("PRAGMA journal_mode")).scalar() == "wal"
        assert db.execute(__import__("sqlalchemy").text("PRAGMA busy_timeout")).scalar() == 30000


def test_sessions_keep_working_while_another_connection_writes(api, tmp_path):
    """In WAL mode a writer holding the file never blocks the request that checks the session cookie."""
    c = api.as_("carol")
    started = threading.Event()

    def hold_the_database():
        conn = sqlite3.connect(str(tmp_path / "api.db"), isolation_level=None, timeout=1)
        conn.execute("BEGIN EXCLUSIVE")
        started.set()
        time.sleep(2.5)
        conn.execute("ROLLBACK")
        conn.close()

    thread = threading.Thread(target=hold_the_database)
    thread.start()
    assert started.wait(5)
    begun = time.time()
    r = c.get("/api/server/auth/me")
    waited = time.time() - begun
    thread.join()
    assert r.status_code == 200 and waited < 2.0


def test_a_rejected_token_says_why_in_the_log(api, caplog):
    import logging

    c = api.as_("carol")
    token = c.cookies.get("chartlane_session")
    with caplog.at_level(logging.WARNING, logger="chartlane.server.security"):
        api.anon().get("/api/server/auth/me", headers={"Authorization": "Bearer garbage"})
        assert "session token rejected: token invalid: DecodeError" in caplog.text
        caplog.clear()
        c.post("/api/server/auth/signout", headers={"X-ChartLane-Client": "web"})
        api.anon().get("/api/server/auth/me", headers={"Authorization": "Bearer " + token})
        assert "session was signed out (revoked)" in caplog.text
    assert token not in caplog.text
