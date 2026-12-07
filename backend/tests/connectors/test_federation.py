# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from types import SimpleNamespace

import duckdb
import pytest
from fastapi import HTTPException

from chartlane.connectors import model_api
from chartlane.connectors.connect_common import ConnectionIn, connector_for
from chartlane.connectors.federation import federated_preview


def _connection(path):
    return ConnectionIn(kind="duckdb", database=str(path))


def _open(connection):
    return connector_for(connection, None)


def _join_model(second_connection="c2"):
    return {
        "tables": [
            {
                "id": "t1",
                "name": "orders",
                "connection": "c1",
                "table": "orders",
            },
            {
                "id": "t2",
                "name": "customers",
                "connection": second_connection,
                "table": "customers",
            },
        ],
        "logical": [
            {
                "id": "l1",
                "physical": {
                    "root": "t1",
                    "joins": [
                        {
                            "left": "t1",
                            "right": "t2",
                            "type": "inner",
                            "on": [
                                {"left": "customer_id", "op": "=", "right": "id"}
                            ],
                        }
                    ],
                    "unions": [],
                },
            }
        ],
        "relationships": [],
    }


def _make_databases(tmp_path):
    orders_path = tmp_path / "orders.duckdb"
    customers_path = tmp_path / "customers.duckdb"
    orders = duckdb.connect(str(orders_path))
    try:
        orders.execute(
            "CREATE TABLE orders AS SELECT * FROM (VALUES "
            "(1, 10, 12.5), (2, 11, 20.0), (3, 12, 30.0)) "
            "AS v(id, customer_id, total)"
        )
    finally:
        orders.close()
    customers = duckdb.connect(str(customers_path))
    try:
        customers.execute(
            "CREATE TABLE customers AS SELECT * FROM (VALUES "
            "(10, 'Ada'), (11, 'Grace'), (12, 'Linus')) AS v(id, name)"
        )
    finally:
        customers.close()
    return orders_path, customers_path


def test_federates_a_join_across_two_duckdb_files(tmp_path):
    orders_path, customers_path = _make_databases(tmp_path)
    connections = {
        "c1": _connection(orders_path),
        "c2": _connection(customers_path),
    }

    result = federated_preview(_join_model(), connections, "l1", 10, _open)

    assert result["truncated"] is False
    assert len(result["rows"]) == 3
    assert [column["name"] for column in result["columns"]][:3] == [
        "id",
        "customer_id",
        "total",
    ]
    by_id = {row[0]: row for row in result["rows"]}
    assert by_id[1][-1] == "Ada"
    assert by_id[2][-1] == "Grace"
    assert by_id[3][-1] == "Linus"
    assert result["ms"] >= 0


def test_federation_row_cap_limits_loaded_tables(tmp_path, monkeypatch):
    orders_path, customers_path = _make_databases(tmp_path)
    monkeypatch.setenv("CHARTLANE_FEDERATION_ROW_CAP", "1")
    connections = {
        "c1": _connection(orders_path),
        "c2": _connection(customers_path),
    }

    result = federated_preview(_join_model(), connections, "l1", 10, _open)

    assert len(result["rows"]) == 1
    assert result["rows"][0][0] == 1
    assert result["rows"][0][-1] == "Ada"
    assert result["truncated"] is True


def test_same_connection_model_is_pushed_down(tmp_path):
    orders_path, customers_path = _make_databases(tmp_path)
    database = duckdb.connect(str(orders_path))
    try:
        database.execute("ATTACH '%s' AS customer_db" % customers_path)
        database.execute(
            "CREATE TABLE customers AS SELECT * FROM customer_db.customers"
        )
        database.execute("DETACH customer_db")
    finally:
        database.close()

    calls = []
    opened = []

    class RecordingConnector:
        dialect = "duckdb"

        def __init__(self, inner):
            self.inner = inner

        def execute(self, sql):
            calls.append(sql)
            return self.inner.execute(sql)

        def close(self):
            self.inner.close()

    def open_recording(connection):
        opened.append(connection.database)
        return RecordingConnector(connector_for(connection, None))

    result = federated_preview(
        _join_model(second_connection="c1"),
        {"c1": _connection(orders_path)},
        "l1",
        10,
        open_recording,
    )

    assert len(result["rows"]) == 3
    assert len(opened) == 1
    assert len(calls) == 3
    assert all("WHERE 1 = 0" in sql.upper() for sql in calls[:2])
    assert "JOIN" in calls[-1].upper()
    assert "LIMIT 11" in calls[-1].upper()


def test_model_preview_route_cleans_passwords_from_400s(monkeypatch):
    password = "hunter2"
    viewer = object()
    caller = SimpleNamespace(viewer=viewer)
    seen_viewers = []
    model = {
        "tables": [
            {"id": "t1", "name": "orders", "connection": "c1", "table": "orders"}
        ],
        "logical": [
            {
                "id": "l1",
                "physical": {"root": "t1", "joins": [], "unions": []},
            }
        ],
        "relationships": [],
    }
    request = model_api.ModelPreviewRequest(
        model=model,
        connections={
            "c1": ConnectionIn(
                kind="duckdb", database="private.duckdb", password=password
            )
        },
        logicalId="l1",
        limit=5,
    )

    monkeypatch.setattr(model_api, "require_role", lambda *args: None)

    def fail_to_connect(connection, actual_viewer):
        seen_viewers.append(actual_viewer)
        raise RuntimeError(
            "authentication failed for %s with password=%s" % (password, password)
        )

    monkeypatch.setattr(model_api, "connector_for", fail_to_connect)

    with pytest.raises(HTTPException) as caught:
        model_api.preview(request, caller=caller)

    assert caught.value.status_code == 400
    assert password not in caught.value.detail
    assert "[redacted]" in caught.value.detail
    assert seen_viewers == [viewer]
