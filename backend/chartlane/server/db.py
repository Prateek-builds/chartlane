# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Database engine, session and schema helpers."""
from contextlib import contextmanager
from typing import Any, Dict, Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool


SQLITE_BUSY_SECONDS = 30.0


class Base(DeclarativeBase):
    pass


def _is_file_database(url: str) -> bool:
    """True for a SQLite file (not the in-memory database, which has no journal to switch)."""
    if not url.startswith("sqlite"):
        return False
    database = make_url(url).database
    return bool(database) and database != ":memory:" and not str(database).startswith("file::memory:")


def make_engine(url: str) -> Engine:
    is_sqlite = url.startswith("sqlite")
    kwargs: Dict[str, Any] = {}

    if is_sqlite:
        # A busy database makes a connection wait (up to 30 s) instead of failing after the 5 s default.
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": SQLITE_BUSY_SECONDS}
        if url == "sqlite://":
            kwargs["poolclass"] = StaticPool
    else:
        kwargs["pool_pre_ping"] = True

    engine = create_engine(url, **kwargs)

    if is_sqlite:

        @event.listens_for(engine, "connect")
        def _enable_sqlite_foreign_keys(
            dbapi_connection: Any, connection_record: Any
        ) -> None:
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA busy_timeout=%d" % int(SQLITE_BUSY_SECONDS * 1000))
                if _is_file_database(url):
                    # Write-ahead logging: readers (every request checks its session) never wait for a writer's commit,
                    # which is what signed people out while a job or the start-up work held the database.
                    cursor.execute("PRAGMA journal_mode=WAL")
                    cursor.execute("PRAGMA synchronous=NORMAL")
            finally:
                cursor.close()

    return engine


def make_session_factory(engine: Engine) -> sessionmaker:
    return sessionmaker(bind=engine, class_=Session, expire_on_commit=False)


def import_job_models() -> None:
    """Register the M8 job tables (queue, schedules, tasks) on Base.metadata when the jobs package has them."""
    # Other packages declare their tables on the same Base (jobs, personal access tokens of the REST API, connector secrets):
    # import them so that create_all, Alembic autogenerate and the migration test see every table.
    for module in (
        "chartlane.jobs.models",
        "chartlane.rest.auth",
        "chartlane.connectors.secretstore",
        "chartlane.connectors.viewer_credentials",
        "chartlane.connectors.pool_versions",
        "chartlane.server.sso.store",
        "chartlane.server.embed.store",
    ):
        try:
            __import__(module)
        except ImportError:
            pass


def add_missing_columns(engine: Engine) -> list:
    """Bring an existing SQLite database up to the models: add every column that a table lacks.

    SQLite databases are created with create_all, which never alters existing tables, so a column added to a model later
    (for example custom_views.is_default) would be missing and every query on the table would fail. NOT NULL columns without a
    server default are added as nullable (SQLite cannot add them otherwise). Returns the list of "table.column" that were added.
    """
    from sqlalchemy import inspect, text

    added = []
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    for table in Base.metadata.sorted_tables:
        if table.name not in existing_tables:
            continue
        have = {column["name"] for column in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name in have or column.primary_key:
                continue
            ddl = "ALTER TABLE %s ADD COLUMN %s %s" % (
                engine.dialect.identifier_preparer.quote(table.name),
                engine.dialect.identifier_preparer.quote(column.name),
                column.type.compile(dialect=engine.dialect),
            )
            default = column.server_default
            if default is not None and getattr(default, "arg", None) is not None:
                arg = default.arg
                sql_default = str(arg.compile(dialect=engine.dialect)) if hasattr(arg, "compile") else "'%s'" % str(arg).replace("'", "''")
                ddl += " DEFAULT %s" % sql_default
                if not column.nullable:
                    ddl += " NOT NULL"
            with engine.begin() as connection:
                connection.execute(text(ddl))
            added.append("%s.%s" % (table.name, column.name))
    return added


def init_db(engine: Engine) -> None:
    # Importing the models registers every table on Base.metadata.
    from chartlane.server import models  # noqa: F401
    import_job_models()

    Base.metadata.create_all(bind=engine)
    if engine.dialect.name == "sqlite":
        add_missing_columns(engine)


@contextmanager
def session_scope(factory: sessionmaker) -> Iterator[Session]:
    session = factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
