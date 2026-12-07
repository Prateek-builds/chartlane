# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Cached database factories and first-run server initialisation."""
import os
import threading
from pathlib import Path
from typing import Dict, Optional, Tuple

from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from . import access, db, models, security
from .config import ServerSettings, get_settings

_cache: Dict[str, Tuple[sessionmaker, Engine]] = {}
_lock = threading.RLock()


def _ensure_schema(engine: Engine, db_url: str) -> None:
    url = make_url(db_url)
    if url.get_backend_name() == "sqlite":
        database = url.database
        if database and database != ":memory:":
            parent = os.path.dirname(os.path.abspath(database))
            os.makedirs(parent, exist_ok=True)
        db.init_db(engine)
        return

    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[2]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "migrations"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")


def _seed_default_schedules(session: Session) -> None:
    """Every site starts with Hourly, Daily, Weekly and Weekday mornings schedules (once; see chartlane.jobs.default_schedules)."""
    from chartlane.jobs.default_schedules import seed_default_schedules

    for site in session.query(models.Site).all():
        seed_default_schedules(session, site)


def _bootstrap(session: Session, settings: ServerSettings) -> None:
    site = (
        session.query(models.Site)
        .filter(models.Site.content_url == "default")
        .first()
    )
    if site is None:
        site = session.query(models.Site).first()
    if site is None:
        site = models.Site(name="Default", content_url="default")
        session.add(site)
        session.flush()
    access.ensure_all_users_group(session, site.id)
    _seed_default_schedules(session)

    username = settings.admin_user
    password = settings.admin_password
    if settings.dev:
        username = username or "admin"
        password = password or "admin"

    if username and password:
        existing = (
            session.query(models.User)
            .filter(models.User.username == username)
            .first()
        )
        if existing is None:
            session.add(
                models.User(
                    username=username,
                    domain="local",
                    display_name="Administrator",
                    auth_source="local",
                    password_hash=security.hash_password(password),
                    server_admin=True,
                )
            )
            session.flush()

    administrators = (
        session.query(models.User)
        .filter(models.User.server_admin.is_(True))
        .all()
    )
    auth_providers = settings.auth_providers or ()
    if (
        not administrators
        and not settings.dev
        and not (settings.admin_user and settings.admin_password)
        and "ldap" not in auth_providers
    ):
        raise RuntimeError(
            "No administrator account: set CHARTLANE_ADMIN_USER and "
            "CHARTLANE_ADMIN_PASSWORD (first start), or enable LDAP with "
            "CHARTLANE_AUTH=ldap,local and CHARTLANE_LDAP_URI"
        )

    for administrator in administrators:
        membership = (
            session.query(models.SiteUser)
            .filter(
                models.SiteUser.site_id == site.id,
                models.SiteUser.user_id == administrator.id,
            )
            .first()
        )
        if membership is None:
            session.add(
                models.SiteUser(
                    site_id=site.id,
                    user_id=administrator.id,
                    site_role="ServerAdministrator",
                )
            )


def get_session_factory(
    settings: Optional[ServerSettings] = None,
) -> sessionmaker:
    """Return the cached factory for a database URL, initialising it once."""
    if settings is None:
        settings = get_settings()
    db_url = settings.db_url

    with _lock:
        cached = _cache.get(db_url)
        if cached is not None:
            return cached[0]

        engine = db.make_engine(db_url)
        try:
            _ensure_schema(engine, db_url)
            factory = db.make_session_factory(engine)
            with db.session_scope(factory) as session:
                _bootstrap(session, settings)
        except Exception:
            engine.dispose()
            raise

        _cache[db_url] = (factory, engine)
        return factory


def reset_factories() -> None:
    """Dispose every cached engine and forget all session factories."""
    with _lock:
        try:
            for _, engine in _cache.values():
                engine.dispose()
        finally:
            _cache.clear()
