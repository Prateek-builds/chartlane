# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Per-viewer credentials for data sources using ``credentials="prompt"``.

Passwords are kept only in the encrypted connection secret store. The table in
this module maps a datasource key and viewer username to an opaque secret ref.
"""

import importlib
import sys
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Callable, Dict, Iterator, Optional

import sqlalchemy as sa
from sqlalchemy.exc import UnboundExecutionError
from sqlalchemy.orm import Session

from chartlane.connectors import pool_versions, registry, secretstore
from chartlane.connectors.base import ConnectionSpec, Connector, ConnectorError
from chartlane.connectors.pools import IdentityRequired, ViewerPools
from chartlane.identity import ViewerContext
from chartlane.server import db as server_db
from chartlane.server.db import Base


# Pool factories run outside the request that stored the credentials. Remember
# the engine used by a bound session so dependency-overridden embedded servers
# and tests still read the same database when a pool opens a connection.
_LAST_BIND: Any = None


class ViewerCredential(Base):
    """The secret reference belonging to one viewer of one data source."""

    __tablename__ = "viewer_credentials"
    __table_args__ = (
        sa.UniqueConstraint(
            "datasource_key",
            "username",
            name="uq_viewer_credentials_datasource_username",
        ),
    )

    id = sa.Column(sa.Integer(), primary_key=True, autoincrement=True)
    datasource_key = sa.Column(sa.String(200), nullable=False)
    username = sa.Column(sa.String(200), nullable=False)
    secret_ref = sa.Column(sa.String(40), nullable=False)
    created_at = sa.Column(sa.DateTime(), nullable=False, default=datetime.utcnow)


class CredentialsRequired(IdentityRequired):
    """Raised when a prompt data source has no credentials for the viewer."""

    def __init__(self, datasource_key: str) -> None:
        prefix = "credentials_required: "
        text = str(datasource_key)
        self.datasource_key = text[len(prefix):] if text.startswith(prefix) else text
        super().__init__(prefix + self.datasource_key)


def _credential_key(ds_key: Any) -> str:
    key = str(ds_key or "").strip()
    if not key:
        raise ValueError("datasource key must not be empty")
    if len(key) > 200:
        raise ValueError("datasource key must not exceed 200 characters")
    return key


def _viewer_username(viewer: Any) -> str:
    username = viewer if isinstance(viewer, str) else getattr(viewer, "username", "")
    if not isinstance(username, str) or not username.strip():
        raise ValueError("a signed-in viewer with a username is required")
    if len(username) > 200:
        raise ValueError("viewer username must not exceed 200 characters")
    return username


def _viewer_owner_id(viewer: Any) -> int:
    value = getattr(viewer, "user_id", None)
    if value is None:
        value = getattr(viewer, "id", 0)
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _remember_bind(db: Session) -> None:
    global _LAST_BIND
    try:
        bind = db.get_bind()
    except Exception:
        return
    # A request can be bound to a Connection whose lifetime ends with the
    # request. Its Engine is safe to use for a later, short-lived session.
    if isinstance(bind, sa.engine.Connection):
        bind = bind.engine
    if bind is not None:
        _LAST_BIND = bind


def _server_engine() -> Any:
    engine = getattr(server_db, "engine", None)
    if engine is not None:
        return engine
    get_engine = getattr(server_db, "get_engine", None)
    if callable(get_engine):
        try:
            return get_engine()
        except Exception:
            # The FastAPI dependency below may still provide a bound session.
            return None
    return None


@contextmanager
def _temporary_session() -> Iterator[Session]:
    """Open a short-lived session on the server repository outside any request."""
    from chartlane.server import bootstrap

    db = bootstrap.get_session_factory()()
    try:
        yield db
    finally:
        db.close()


def _lookup_row(db: Session, ds_key: str, username: str) -> Optional[ViewerCredential]:
    _remember_bind(db)
    # Metadata-only embedded databases may import this model after their initial
    # create_all. Alembic migrations remain the normal production schema path.
    ViewerCredential.__table__.create(db.get_bind(), checkfirst=True)
    return (
        db.query(ViewerCredential)
        .filter(
            ViewerCredential.datasource_key == ds_key,
            ViewerCredential.username == username,
        )
        .first()
    )


def _invalidate_pools(ds_key: str) -> None:
    """Close prompt pools whose credentials may have changed."""
    from chartlane.data import run

    with run._LOCK:
        victims = [
            (key, pool)
            for key, pool in run._POOLS.items()
            if getattr(pool, "_viewer_datasource_key", None) == ds_key
        ]
        for key, _pool in victims:
            run._POOLS.pop(key, None)
    for _key, pool in victims:
        pool.close()


def store_viewer_credentials(
    db: Session,
    ds_key: str,
    viewer: Any,
    user: str,
    password: str,
    site_id: int = 0,
) -> None:
    """Create or replace a viewer's encrypted credentials."""
    key = _credential_key(ds_key)
    username = _viewer_username(viewer)
    if not isinstance(user, str) or not isinstance(password, str):
        raise ValueError("credential user and password must be strings")

    try:
        row = _lookup_row(db, key, username)
        old_ref = row.secret_ref if row is not None else ""
        new_ref = secretstore.put_secret(
            db, int(site_id or 0), _viewer_owner_id(viewer), user, password
        )
        if row is None:
            row = ViewerCredential(
                datasource_key=key,
                username=username,
                secret_ref=new_ref,
                created_at=datetime.utcnow(),
            )
            db.add(row)
        else:
            row.secret_ref = new_ref
            row.created_at = datetime.utcnow()
        db.flush()
        if old_ref and old_ref != new_ref:
            secretstore.delete_secret(db, old_ref)
        pool_versions.bump(db, key)
        db.commit()
    except Exception:
        db.rollback()
        raise
    _invalidate_pools(key)


def get_viewer_credentials(
    db: Session, ds_key: str, username: str
) -> Optional[Dict[str, str]]:
    """Return decrypted credentials, or ``None`` when none are stored."""
    key, name = str(ds_key or ""), str(username or "")
    if not key or not name:
        return None
    row = _lookup_row(db, key, name)
    if row is None or not secretstore.secret_exists(db, row.secret_ref):
        return None
    return secretstore.get_secret(db, row.secret_ref)


def has_viewer_credentials(db: Session, ds_key: str, username: str) -> bool:
    """Return whether the viewer has a mapping to an existing secret."""
    key, name = str(ds_key or ""), str(username or "")
    if not key or not name:
        return False
    row = _lookup_row(db, key, name)
    return bool(row is not None and secretstore.secret_exists(db, row.secret_ref))


def delete_viewer_credentials(db: Session, ds_key: str, username: str) -> bool:
    """Delete both the mapping and its secret; return whether a row existed."""
    key, name = str(ds_key or ""), str(username or "")
    if not key or not name:
        return False
    try:
        row = _lookup_row(db, key, name)
        if row is None:
            return False
        secret_ref = row.secret_ref
        db.delete(row)
        db.flush()
        secretstore.delete_secret(db, secret_ref)
        pool_versions.bump(db, key)
        db.commit()
    except Exception:
        db.rollback()
        raise
    _invalidate_pools(key)
    return True


def _datasource_key(datasource: dict) -> str:
    published_id = datasource.get("published_id", datasource.get("publishedId"))
    if published_id is not None:
        return "pub-%s" % published_id
    raw_key = datasource.get("id", datasource.get("key", ""))
    key = str(raw_key or "")
    return "pub-%s" % key if key.isdigit() else key


def factory_for(
    datasource: dict,
) -> Callable[[ConnectionSpec, Optional[ViewerContext]], Connector]:
    """Return the connector factory appropriate for the credential mode."""
    connection = datasource.get("connection") or {}
    if connection.get("credentials", "embedded") != "prompt":
        def embedded_factory(
            spec: ConnectionSpec, viewer: Optional[ViewerContext]
        ) -> Connector:
            return registry.create_connector(spec, viewer)

        return embedded_factory

    ds_key = _datasource_key(datasource)

    def prompt_factory(
        spec: ConnectionSpec, viewer: Optional[ViewerContext]
    ) -> Connector:
        username = getattr(viewer, "username", "") if viewer is not None else ""
        if not isinstance(username, str) or not username.strip():
            raise CredentialsRequired(ds_key)
        try:
            with _temporary_session() as db:
                credentials = get_viewer_credentials(db, ds_key, username)
        except UnboundExecutionError:
            # An unconfigured standalone metadata session cannot contain any
            # usable viewer mapping; surface the normal credential prompt.
            raise CredentialsRequired(ds_key) from None
        if not credentials:
            raise CredentialsRequired(ds_key)

        kind = spec.kind
        if kind not in registry._FACTORIES and kind in registry._LAZY_KINDS:
            importlib.import_module("chartlane.connectors.%s_conn" % kind)
        connector_factory = registry._FACTORIES.get(kind)
        if connector_factory is None:
            raise ConnectorError("Unknown connector kind: %s" % kind)
        return connector_factory(spec, credentials, viewer)

    return prompt_factory


class _PromptPools(ViewerPools):
    """Pool by viewer while letting the factory raise CredentialsRequired."""

    def _identity_key(self, viewer):
        username = getattr(viewer, "username", "") if viewer is not None else ""
        return (username if isinstance(username, str) else ""), viewer


class _RegisteredKinds(tuple):
    def __contains__(self, kind):
        return (
            tuple.__contains__(self, kind)
            or kind in registry._FACTORIES
            or kind in registry._LAZY_KINDS
        )


def _install_run_integration() -> None:
    """Activate dynamically registered connector kinds in the data engine."""
    from chartlane.data import run

    if not isinstance(run.CONNECTOR_KINDS, _RegisteredKinds):
        run.CONNECTOR_KINDS = _RegisteredKinds(run.CONNECTOR_KINDS)


_install_run_integration()
if "chartlane.connectors.credentials_api" not in sys.modules:
    importlib.import_module("chartlane.connectors.credentials_api")


__all__ = [
    "CredentialsRequired",
    "ViewerCredential",
    "delete_viewer_credentials",
    "factory_for",
    "get_viewer_credentials",
    "has_viewer_credentials",
    "store_viewer_credentials",
]
