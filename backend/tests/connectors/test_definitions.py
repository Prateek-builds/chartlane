# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for persistent connector data source definitions."""

from copy import deepcopy

import pytest

from chartlane.connectors import definitions
from tests.server.conftest import db  # noqa: F401


def _source():
    return {
        "id": "ds_warehouse_ab12",
        "name": "Warehouse",
        "connection": {
            "kind": "duckdb",
            "database": "warehouse.duckdb",
            "options": {"path": "warehouse.duckdb"},
        },
        "table": "orders",
    }


def test_save_and_load_roundtrip(db):
    datasource = _source()
    expected = deepcopy(datasource)

    definitions.save_definition(db, 3, 8, datasource)
    datasource["connection"]["options"]["path"] = "changed.duckdb"
    db.commit()

    assert definitions.load_definition(db, datasource["id"]) == {
        "site_id": 3,
        "owner_id": 8,
        "content": expected,
    }
    assert definitions.load_definition(db, "ds_missing") is None


def test_save_upserts_by_datasource_id(db):
    definitions.save_definition(db, 1, 2, _source())
    db.commit()

    replacement = _source()
    replacement["name"] = "Replacement"
    replacement["table"] = "customers"
    definitions.save_definition(db, 4, 5, replacement)
    db.commit()

    assert db.query(definitions.ConnectDefinition).count() == 1
    assert definitions.load_definition(db, replacement["id"]) == {
        "site_id": 4,
        "owner_id": 5,
        "content": replacement,
    }


def test_delete_rejects_the_wrong_owner(db):
    datasource = _source()
    definitions.save_definition(db, 0, 12, datasource)
    db.commit()

    assert not definitions.delete_definition(
        db, datasource["id"], owner_id=99
    )
    assert definitions.load_definition(db, datasource["id"]) is not None


def test_delete_allows_the_right_owner(db):
    datasource = _source()
    definitions.save_definition(db, 0, 12, datasource)
    db.commit()

    assert definitions.delete_definition(db, datasource["id"], owner_id=12)
    db.commit()

    assert definitions.load_definition(db, datasource["id"]) is None
    assert not definitions.delete_definition(db, datasource["id"])


def test_save_rejects_a_nested_connection_password(db):
    datasource = _source()
    datasource["connection"]["options"]["credentials"] = [
        {"password": "secret"}
    ]

    with pytest.raises(ValueError, match="password"):
        definitions.save_definition(db, 0, 0, datasource)

    assert definitions.load_definition(db, datasource["id"]) is None


def test_save_rejects_a_missing_or_non_string_id(db):
    datasource = _source()
    del datasource["id"]

    with pytest.raises(ValueError, match="id"):
        definitions.save_definition(db, 0, 0, datasource)

    datasource["id"] = 123
    with pytest.raises(ValueError, match="id"):
        definitions.save_definition(db, 0, 0, datasource)
