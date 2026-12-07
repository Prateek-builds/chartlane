# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.importer.convert import import_bytes
from chartlane.migrate.dsmap import to_engine_description
from .conftest import corpus


def ds_of(name, i=0):
    return import_bytes(corpus(name), name)["workbook"]["datasources"][i]


def test_exasol_table_with_initial_sql():
    d = to_engine_description(ds_of("retail_exasol.twb"))
    assert d["kind"] == "exasol" and d["name"] == "Orders (SALES)"
    assert d["connection"] == {"host": "exasol-prod.example.internal", "port": 8563, "database": "", "schema": "SALES", "secret_ref": None,
                               "options": {}, "identity": "initial_sql",
                               "initial_sql": "EXECUTE SCRIPT SECURITY.REGISTER_SESSION('[TableauServerUser]', '[TableauServerUserFull]')"}
    assert d["table"] == "SALES.ORDERS" and d["custom_sql"] is None


def test_trino_custom_sql_parameter_syntax_and_identity():
    d = to_engine_description(ds_of("trino_customsql.twb"))
    assert d["kind"] == "trino" and d["connection"]["database"] == "hive" and d["connection"]["schema"] == "finance"
    assert d["connection"]["identity"] == "initial_sql" and d["connection"]["initial_sql"].startswith("CALL audit.register_user")
    assert d["table"] is None and "<Parameters.Region Filter>" in d["custom_sql"] and "[Parameters]" not in d["custom_sql"]


def test_mysql_and_trino_without_initial_sql_identity():
    m = to_engine_description(ds_of("mysql_orders.twb"))
    assert m["kind"] == "mysql" and m["connection"]["identity"] == "none" and m["connection"]["port"] == 3306 and m["connection"]["initial_sql"] is None
    ds = ds_of("trino_customsql.twb")
    ds["initialSql"] = None
    assert to_engine_description(ds)["connection"]["identity"] == "impersonate"


def test_join_becomes_custom_sql():
    d = to_engine_description(ds_of("postgres_join.twb"))
    assert d["kind"] == "postgres" and d["table"] is None
    assert d["custom_sql"] == "SELECT * FROM public.events INNER JOIN public.users ON events.user_id = users.id"


def test_extract_and_unmovable_kinds():
    ds = ds_of("extract_sales.twb")
    ds["extract"]["parquet"] = "/tmp/x.parquet"
    assert to_engine_description(ds) == {"name": "Sales Extract", "kind": "extract", "extract": {"parquet": "/tmp/x.parquet"}}
    for name, i in (("published_consumer.twb", 0), ("unsupported_features.twb", 0)):
        with pytest.raises(ValueError):
            to_engine_description(ds_of(name, i))
