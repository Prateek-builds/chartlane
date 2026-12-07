# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.connectors.messages import friendly_error
from tests.server.conftest import api, db  # noqa: F401

CASES = [
    (ConnectionRefusedError("[Errno 61] Connection refused"), "postgres", "db.example", "sales", 'Unable to connect to the PostgreSQL server "db.example". Check that the server is running'),
    (OSError("[Errno -2] Name or service not known"), "exasol", "exa.example", "", 'Unable to connect to the Exasol server "exa.example"'),
    (RuntimeError('FATAL: password authentication failed for user "svc"'), "postgres", "h", "d", "The user name or password is incorrect."),
    (RuntimeError("(1045, \"Access denied for user 'svc'@'1.2.3.4' (using password: YES)\")"), "mysql", "h", "d", "The user name or password is incorrect."),
    (RuntimeError('FATAL: database "nope" does not exist'), "postgres", "h", "nope", 'The PostgreSQL database "nope" could not be found.'),
    (RuntimeError("Catalog 'zzz' not found"), "trino", "h", "zzz", 'The Trino database "zzz" could not be found.'),
    (RuntimeError("permission denied for table orders"), "postgres", "h", "d", "You do not have permission to use this data."),
    (TimeoutError("timed out"), "trino", "trino.example", "tpch", 'The Trino server "trino.example" did not respond in time.'),
    (ValueError("syntax error at or near FROM"), "mysql", "h", "d", "MySQL error: syntax error at or near FROM"),
]


@pytest.mark.parametrize("exc,kind,host,db,expected", CASES)
def test_categories(exc, kind, host, db, expected):
    out = friendly_error(exc, kind, host, db)
    assert out.startswith(expected), out


def test_detail_line_and_length():
    out = friendly_error(ConnectionRefusedError("[Errno 61] Connection refused"), "postgres", "h", "d")
    assert "\nDetailed Error Message: " in out and "Connection refused" in out
    long = friendly_error(RuntimeError("x" * 2000), "mysql", "h", "d")
    assert len(long) < 500


def test_secrets_are_scrubbed():
    out = friendly_error(RuntimeError("could not connect with password=TOPSECRET99 user=svc"), "postgres", "h", "d", secrets=["TOPSECRET99"])
    assert "TOPSECRET99" not in out
    out = friendly_error(RuntimeError("connection refused: postgresql://svc:TOPSECRET99@h/db"), "postgres", "h", "d", secrets=["TOPSECRET99"])
    assert "TOPSECRET99" not in out


def test_missing_host_and_unknown_kind():
    assert 'the server' in friendly_error(ConnectionRefusedError("refused"), "postgres", "", "").lower() or "server" in friendly_error(ConnectionRefusedError("refused"), "postgres", "", "")
    assert friendly_error(RuntimeError("boom"), "oracle", "h", "d").startswith("oracle error: boom")


def test_connect_test_route_uses_friendly_text(api):
    from tests.server.conftest import api as _a  # noqa: F401
    r = api.as_("carol").post("/api/connect/test", json={"connection": {"kind": "postgres", "host": "127.0.0.1", "port": 1, "database": "x", "user": "u", "password": "TOPSECRET123"}})
    j = r.json()
    assert j["ok"] is False and j["error"].startswith('Unable to connect to the PostgreSQL server "127.0.0.1"') and "TOPSECRET123" not in j["error"]


def test_query_runner_502_uses_friendly_text():
    from fastapi import HTTPException
    from chartlane.api import query_runner
    from chartlane.connectors.base import ConnectorError

    def boom(*a, **k):
        raise ConnectorError("connection refused")

    orig = query_runner.run_sheet
    query_runner.run_sheet = boom
    try:
        class Admin:
            anonymous = False
            principal = {"role": "ServerAdministrator"}
            viewer = None
        class Viewer:
            anonymous = False
            principal = {"role": "Viewer"}
            viewer = None
        ds = {"id": "d", "kind": "trino", "connection": {"host": "trino.example", "database": "tpch"}}
        with pytest.raises(HTTPException) as e:
            query_runner.run_query(Admin(), {}, {}, None, None, ds)
        assert e.value.status_code == 502 and 'Unable to connect to the Trino server "trino.example"' in e.value.detail["message"]
        with pytest.raises(HTTPException) as e:
            query_runner.run_query(Viewer(), {}, {}, None, None, ds)
        assert e.value.status_code == 502 and e.value.detail["code"] == "datasource_unreachable"
        assert "trino.example" not in str(e.value.detail)  # final-20: no host for non-admins
    finally:
        query_runner.run_sheet = orig
