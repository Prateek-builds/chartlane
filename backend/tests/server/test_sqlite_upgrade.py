# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""An existing SQLite database made by an older version gets the columns that newer models added (no alembic on SQLite)."""
import sqlite3

from sqlalchemy import create_engine, inspect

from chartlane.server import db, models  # noqa: F401


def test_missing_columns_are_added_to_an_existing_sqlite_database(tmp_path):
    path = str(tmp_path / "old.db")
    engine = create_engine("sqlite:///" + path)
    db.init_db(engine)
    engine.dispose()
    con = sqlite3.connect(path)
    con.execute("ALTER TABLE custom_views DROP COLUMN is_default")      # the schema of the previous release
    con.commit()
    con.close()

    engine = create_engine("sqlite:///" + path)
    assert "is_default" not in {c["name"] for c in inspect(engine).get_columns("custom_views")}
    db.init_db(engine)
    assert "is_default" in {c["name"] for c in inspect(engine).get_columns("custom_views")}
    with engine.begin() as connection:
        connection.exec_driver_sql("INSERT INTO sites(name, content_url, state, created_at, settings) VALUES ('s','s','Active','2026-01-01','{}')")
    assert db.add_missing_columns(engine) == []                          # idempotent
    engine.dispose()
