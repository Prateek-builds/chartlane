# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime

import duckdb
import sqlalchemy as sa

from chartlane.data.connect import extract, make_engine


def _make_sqlite_source(tmp_path):
    path = tmp_path / "source.sqlite"
    sa_engine = sa.create_engine("sqlite:///" + str(path))
    metadata = sa.MetaData()
    sales = sa.Table(
        "sales",
        metadata,
        sa.Column("id", sa.Integer),
        sa.Column("name", sa.String(40)),
        sa.Column("amount", sa.Float),
        sa.Column("active", sa.Boolean),
        sa.Column("day", sa.Date),
        sa.Column("created_at", sa.DateTime),
    )
    metadata.create_all(sa_engine)
    with sa_engine.begin() as connection:
        connection.execute(
            sales.insert(),
            [
                {
                    "id": 1,
                    "name": "alpha",
                    "amount": 12.5,
                    "active": True,
                    "day": datetime.date(2024, 1, 1),
                    "created_at": datetime.datetime(2024, 1, 1, 10, 30),
                },
                {
                    "id": 2,
                    "name": "beta",
                    "amount": 20.0,
                    "active": False,
                    "day": datetime.date(2024, 1, 2),
                    "created_at": datetime.datetime(2024, 1, 2, 11, 45),
                },
            ],
        )
    sa_engine.dispose()
    return path


def test_sqlite_live_engine_columns_execute_and_sql_relation(tmp_path):
    path = _make_sqlite_source(tmp_path)
    live = make_engine("SQLITE", str(path), table="sales")
    try:
        assert live.dialect == "sqlite"
        assert live.relation == '"sales"'
        assert live.columns() == [
            ("id", "INTEGER"),
            ("name", "VARCHAR"),
            ("amount", "DOUBLE"),
            ("active", "BOOLEAN"),
            ("day", "DATE"),
            ("created_at", "TIMESTAMP"),
        ]

        columns, rows = live.execute(
            "SELECT id, name, amount FROM %s ORDER BY id" % live.relation
        )
        assert columns == ["id", "name", "amount"]
        assert rows == [[1, "alpha", 12.5], [2, "beta", 20.0]]
    finally:
        live.sa_engine.dispose()

    query = "SELECT id, name, amount FROM sales WHERE id > 1"
    sql_live = make_engine(
        "sqlite", "sqlite:///" + str(path), sql=query
    )
    try:
        assert sql_live.relation == "(%s) AS t" % query
        assert sql_live.columns() == [
            ("id", "INTEGER"),
            ("name", "VARCHAR"),
            ("amount", "DOUBLE"),
        ]
        columns, rows = sql_live.execute(
            "SELECT * FROM %s" % sql_live.relation
        )
        assert columns == ["id", "name", "amount"]
        assert rows == [[2, "beta", 20.0]]
    finally:
        sql_live.sa_engine.dispose()


def test_extract_copies_sqlite_relation_into_duckdb(tmp_path):
    path = _make_sqlite_source(tmp_path)
    live = make_engine("sqlite", str(path), table="sales")
    target = duckdb.connect(":memory:")
    expected_columns = ["id", "name", "amount", "active", "day", "created_at"]
    try:
        assert extract(live, target, "sales_copy") == expected_columns
        described = target.execute(
            'DESCRIBE SELECT * FROM "sales_copy"'
        ).fetchall()
        assert [row[0] for row in described] == expected_columns
        assert target.execute(
            'SELECT id, name, amount FROM "sales_copy" ORDER BY id'
        ).fetchall() == [(1, "alpha", 12.5), (2, "beta", 20.0)]
    finally:
        target.close()
        live.sa_engine.dispose()
