# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import time

import pytest

from chartlane.connectors.base import (ConnectionSpec, Connector, ConnectorError, QueryCancelled, QueryResult,
                                   QueryTimeout, SecretError, TableInfo)
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.registry import create_connector, register
from chartlane.connectors.secrets import resolve_secret
from chartlane.identity import ViewerContext


def test_secret_env_and_file(tmp_path):
    env = {"DB_USER": "svc", "DB_PASSWORD": "pw-123"}
    assert resolve_secret("env:DB", env=env) == {"user": "svc", "password": "pw-123"}
    f = tmp_path / "s.json"
    f.write_text('{"user": "a", "password": "b"}')
    assert resolve_secret("file:%s" % f) == {"user": "a", "password": "b"}


@pytest.mark.parametrize("ref", ["", "hunter2", "env:", "file:/nope/missing.json", "env:NOPE"])
def test_secret_bad_refs(ref):
    with pytest.raises(SecretError):
        resolve_secret(ref, env={})


def test_secret_never_leaks_in_errors():
    try:
        resolve_secret("env:X", env={"X_USER": "u"})  # password missing
    except SecretError as e:
        assert "u" != str(e)
    spec = ConnectionSpec(kind="fake", secret_ref="env:DB")
    assert "pw-123" not in repr(spec)


def test_spec_is_frozen_and_defaults():
    s = ConnectionSpec(kind="exasol", host="h", port=8563)
    assert s.identity == "none" and s.initial_sql == "" and s.secret_ref == ""
    with pytest.raises(Exception):
        s.kind = "x"


def test_fake_connector_records_viewer_and_results():
    v = ViewerContext(username="ann")
    c = FakeConnector(results={"SELECT 1": QueryResult(["a"], ["integer"], [[1]])}, viewer=v)
    with c:
        res = c.execute("SELECT 1")
    assert res.rows == [[1]] and res.columns == ["a"]
    assert c.statements == [("SELECT 1", "ann")]
    assert c.closed


def test_fake_connector_anonymous_viewer_recorded_as_none():
    c = FakeConnector()
    c.connect()
    c.execute("SELECT 2")
    assert c.statements == [("SELECT 2", None)]


def test_fake_timeout_and_cancel_and_fail():
    c = FakeConnector(delay=0.5)
    c.connect()
    with pytest.raises(QueryTimeout):
        c.execute("SELECT 1", timeout=0.05)
    c2 = FakeConnector(fail_with=ConnectorError("boom"))
    c2.connect()
    with pytest.raises(ConnectorError):
        c2.execute("SELECT 1")
    c3 = FakeConnector(delay=0.3)
    c3.connect()
    import threading
    threading.Timer(0.05, c3.cancel).start()
    with pytest.raises(QueryCancelled):
        c3.execute("SELECT 1")


def test_fake_tables():
    c = FakeConnector(table_infos=[TableInfo("orders", "s", [("id", "integer")])])
    assert c.tables()[0].name == "orders"
    assert c.tables("other") == []


def test_registry_creates_with_resolved_secret_and_viewer(monkeypatch):
    monkeypatch.setenv("T_USER", "svc")
    monkeypatch.setenv("T_PASSWORD", "pw")
    seen = {}

    def factory(spec, creds, viewer):
        seen.update(spec=spec, creds=creds, viewer=viewer)
        return FakeConnector(viewer=viewer)

    register("fakekind", factory)
    v = ViewerContext(username="bob")
    c = create_connector(ConnectionSpec(kind="fakekind", secret_ref="env:T"), viewer=v)
    assert isinstance(c, Connector) and seen["creds"] == {"user": "svc", "password": "pw"}
    assert seen["viewer"] is v


def test_registry_unknown_kind_and_no_secret_needed_for_fake():
    with pytest.raises(ConnectorError):
        create_connector(ConnectionSpec(kind="nosuch"))
    assert isinstance(create_connector(ConnectionSpec(kind="fake")), FakeConnector)
