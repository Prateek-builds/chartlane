# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parquet-backed data tables with atomic writes and lock-free readers."""

import os
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Set

import duckdb

from chartlane.data.engine import DuckDBEngine
from chartlane.data.filelock import FileLock, lock_for
from chartlane.data.store_util import home


_reader_con = None
_reader_pid = None
_reader_guard = threading.Lock()


def _quote_identifier(name) -> str:
    return '"%s"' % str(name).replace('"', '""')


def _sql_literal(value) -> str:
    return "'%s'" % str(value).replace("'", "''")


def tables_dir() -> Path:
    path = home() / "tables"
    path.mkdir(parents=True, exist_ok=True)
    return path


def table_path(table) -> Path:
    return tables_dir() / ("%s.parquet" % table)


def table_exists(table) -> bool:
    return table_path(table).is_file()


def list_tables() -> Set[str]:
    return {
        path.stem.lower()
        for path in tables_dir().glob("*.parquet")
        if path.is_file()
    }


def writer_lock() -> FileLock:
    return lock_for(home() / ".writer.lock")


@contextmanager
def scratch():
    con = duckdb.connect(":memory:")
    try:
        yield con
    finally:
        con.close()


def _publish_relation(con, table, relation: str) -> int:
    destination = table_path(table)
    temporary = tables_dir() / (
        ".%s.%s.tmp" % (table, uuid.uuid4().hex)
    )

    try:
        row = con.execute(
            "SELECT COUNT(*) FROM %s" % relation
        ).fetchone()
        row_count = int(row[0])
        con.execute(
            "COPY (SELECT * FROM %s) TO %s (FORMAT PARQUET)"
            % (relation, _sql_literal(temporary))
        )
        os.replace(str(temporary), str(destination))
        return row_count
    except BaseException:
        try:
            temporary.unlink()
        except OSError:
            pass
        raise


def publish_table(con, table) -> int:
    with writer_lock():
        return _publish_relation(con, table, _quote_identifier(table))


def drop_table(table) -> None:
    with writer_lock():
        try:
            table_path(table).unlink()
        except FileNotFoundError:
            pass


def _reader_connection():
    global _reader_con, _reader_pid

    pid = os.getpid()
    with _reader_guard:
        if _reader_con is not None and _reader_pid != pid:
            try:
                _reader_con.close()
            except Exception:
                pass
            _reader_con = None

        if _reader_con is None:
            _reader_con = duckdb.connect(":memory:")
            _reader_pid = pid

        return _reader_con


def reset_readers() -> None:
    global _reader_con, _reader_pid

    with _reader_guard:
        con = _reader_con
        _reader_con = None
        _reader_pid = None
        _VIEWS.clear()
        if con is not None:
            try:
                con.close()
            except Exception:
                pass


_VIEWS = {}
_VIEW_LOCK = threading.Lock()


def reader_engine(table) -> DuckDBEngine:
    path = table_path(table)
    if not path.is_file():
        raise KeyError(table)

    connection = _reader_connection()
    quoted = '"%s"' % str(table).replace('"', '""')
    key = (id(connection), str(table))
    with _VIEW_LOCK:
        # the view re-reads the Parquet file on every query, so an atomic file swap is seen at once
        if _VIEWS.get(key) != str(path):
            connection.execute(
                "CREATE OR REPLACE VIEW %s AS SELECT * FROM read_parquet(%s)" % (quoted, _sql_literal(path))
            )
            _VIEWS[key] = str(path)
    return DuckDBEngine(connection.cursor(), quoted)


def migrate_legacy() -> None:
    legacy = home() / "extracts.duckdb"
    migrated = home() / "extracts.duckdb.migrated"

    if not legacy.exists() or list_tables():
        return

    with writer_lock():
        if not legacy.exists() or list_tables():
            return

        with scratch() as con:
            con.execute(
                "ATTACH %s AS legacy (READ_ONLY)" % _sql_literal(legacy)
            )
            rows = con.execute(
                "SELECT table_name FROM duckdb_tables() "
                "WHERE database_name = 'legacy' ORDER BY table_name"
            ).fetchall()

            for row in rows:
                table = str(row[0])
                relation = "legacy.%s" % _quote_identifier(table)
                _publish_relation(con, table, relation)

        os.replace(str(legacy), str(migrated))
