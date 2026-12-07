# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.migrate.mover_connections import complete_description


def test_missing_host_and_port_are_filled_from_the_rest_connections(tableau):
    d = {"kind": "exasol", "connection": {"host": "", "port": None, "database": "", "schema": "SALES", "secret_ref": None}, "table": "T"}
    out = complete_description(tableau, "d1", d)
    assert out["connection"]["host"] == "exasol-prod.example.internal" and out["connection"]["port"] == 8563
    assert out["connection"]["schema"] == "SALES" and out["connection"]["secret_ref"] is None and "password" not in out["connection"]


def test_existing_values_and_unknown_sources_are_left_alone(tableau):
    d = {"kind": "exasol", "connection": {"host": "mine", "port": 1, "database": "", "schema": "", "secret_ref": None}}
    assert complete_description(tableau, "d1", d)["connection"]["host"] == "mine"
    assert complete_description(tableau, "nope", {"kind": "exasol", "connection": {"host": ""}})["connection"]["host"] == ""
    assert complete_description(tableau, "d1", {"kind": "extract", "extract": {"parquet": None}}) == {"kind": "extract", "extract": {"parquet": None}}
