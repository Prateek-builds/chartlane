# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Alembic migration 0001 matches the ORM models."""
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import inspect

from chartlane.server.db import Base, make_engine

BACKEND = Path(__file__).resolve().parents[2]


def cfg(url):
    c = Config(str(BACKEND / "alembic.ini"))
    c.set_main_option("script_location", str(BACKEND / "migrations"))
    c.set_main_option("sqlalchemy.url", url)
    return c


def test_upgrade_head_matches_models_and_downgrades(tmp_path):
    url = "sqlite:///%s" % (tmp_path / "mig.db")
    command.upgrade(cfg(url), "head")
    command.upgrade(cfg(url), "head")                                   # running twice is a no-op
    engine = make_engine(url)
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
        tables = set(inspect(conn).get_table_names())
    assert diff == [], diff
    assert set(Base.metadata.tables) <= tables and "alembic_version" in tables
    command.downgrade(cfg(url), "base")
    with make_engine(url).connect() as conn:
        assert set(inspect(conn).get_table_names()) <= {"alembic_version"}


def test_env_reads_database_url_from_chartlane_settings(tmp_path, monkeypatch):
    url = "sqlite:///%s" % (tmp_path / "env.db")
    monkeypatch.setenv("CHARTLANE_DB_URL", url)
    c = Config(str(BACKEND / "alembic.ini"))
    c.set_main_option("script_location", str(BACKEND / "migrations"))
    command.upgrade(c, "head")                                          # no sqlalchemy.url in the config: env.py falls back to CHARTLANE_DB_URL
    with make_engine(url).connect() as conn:
        assert "users" in inspect(conn).get_table_names()
