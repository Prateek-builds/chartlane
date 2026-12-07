# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent storage and origin helpers for embedded ChartLane views."""

import base64
import hashlib
import ipaddress
import re
import secrets
from datetime import datetime
from typing import Any, Iterable, List, Optional, Tuple
from urllib.parse import urlsplit

import sqlalchemy as sa
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from chartlane.server.config import get_settings
from chartlane.server.db import Base


_DEFAULT_SCOPES = ["chartlane:views:embed"]
_LOCAL_HTTP_HOSTS = ("localhost", "127.0.0.1")
_HOST_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")


class ConnectedApp(Base):
    """An external application permitted to authenticate embedded views."""

    __tablename__ = "connected_apps"

    id = sa.Column(sa.String(32), primary_key=True)
    site_id = sa.Column(sa.Integer(), nullable=False)
    name = sa.Column(sa.String(200), nullable=False)
    secret = sa.Column(sa.Text(), nullable=False)
    allowed_domains = sa.Column(sa.JSON(), nullable=False, default=list)
    scopes = sa.Column(
        sa.JSON(), nullable=False, default=lambda: list(_DEFAULT_SCOPES)
    )
    enabled = sa.Column(sa.Boolean(), nullable=False, default=True)
    created_by = sa.Column(sa.Integer(), nullable=False)
    created_at = sa.Column(
        sa.DateTime(), nullable=False, default=datetime.utcnow
    )
    last_used_at = sa.Column(sa.DateTime(), nullable=True)


class EmbedSetting(Base):
    """Site-wide embedding settings."""

    __tablename__ = "embed_settings"

    site_id = sa.Column(sa.Integer(), primary_key=True)
    allowed_domains = sa.Column(sa.JSON(), nullable=False, default=list)


class EmbedReplay(Base):
    """A JWT identifier retained until the token expires."""

    __tablename__ = "embed_replay"

    jti = sa.Column(sa.String(255), primary_key=True)
    expires_at = sa.Column(sa.DateTime(), nullable=False)


def _fernet() -> Fernet:
    """Build the embedding Fernet instance from the server secret."""
    secret = get_settings().secret.encode("utf-8")
    digest = hashlib.sha256(b"chartlane-embed|" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _encrypt_secret(value: str) -> str:
    token = _fernet().encrypt(value.encode("utf-8")).decode("ascii")
    return "enc:" + token


def _decrypt_secret(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    if not value.startswith("enc:"):
        # Accept plaintext values from manually created or older rows.
        return value
    try:
        plaintext = _fernet().decrypt(value[4:].encode("ascii"))
        return plaintext.decode("utf-8")
    except (InvalidToken, TypeError, ValueError, UnicodeError):
        return None


def _validate_host(host: str, wildcard: bool = False) -> None:
    if not host or len(host) > 253:
        raise ValueError("Invalid origin host")

    if ":" in host:
        if wildcard:
            raise ValueError("A wildcard origin requires a DNS hostname")
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            raise ValueError("Invalid origin host") from None
        return

    if re.fullmatch(r"[0-9.]+", host):
        if wildcard:
            raise ValueError("A wildcard origin requires a DNS hostname")
        try:
            ipaddress.IPv4Address(host)
        except ValueError:
            raise ValueError("Invalid origin host") from None
        return

    labels = host.split(".")
    for label in labels:
        if (
            not label
            or len(label) > 63
            or _HOST_LABEL.fullmatch(label) is None
        ):
            raise ValueError("Invalid origin host")


def normalize_origin(value: str) -> str:
    """Return a canonical HTTP(S) origin or raise ValueError.

    HTTP is restricted to local development hosts. Wildcards are HTTPS-only,
    must cover a subdomain such as ``*.example.com``, and cannot include a
    port. A single trailing slash is accepted and removed; other paths,
    queries, fragments, credentials, and malformed ports are rejected.
    """
    if not isinstance(value, str):
        raise ValueError("Origin must be a string")

    text = value.strip()
    if not text:
        raise ValueError("Origin must not be empty")
    if any(char.isspace() for char in text) or "\\" in text:
        raise ValueError("Origin contains invalid whitespace or characters")

    try:
        parsed = urlsplit(text)
        host = parsed.hostname
        port = parsed.port
        username = parsed.username
        password = parsed.password
    except ValueError:
        raise ValueError("Invalid origin") from None

    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Origin must use http:// or https://")
    if username is not None or password is not None:
        raise ValueError("Origin must not contain credentials")
    if (
        parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
        or "?" in text
        or "#" in text
    ):
        raise ValueError("Origin must not contain a path, query, or fragment")
    if parsed.netloc.endswith(":"):
        raise ValueError("Origin contains an invalid port")
    if not host:
        raise ValueError("Origin must contain a host")

    host = host.lower()
    wildcard = host.startswith("*.")

    if wildcard:
        if scheme != "https":
            raise ValueError("Wildcard origins must use HTTPS")
        if port is not None:
            raise ValueError("Wildcard origins must not include a port")
        base_host = host[2:]
        if "." not in base_host:
            raise ValueError("Wildcard origins must include a base domain")
        _validate_host(base_host, wildcard=True)
        canonical_host = host
    else:
        if "*" in host:
            raise ValueError("Invalid wildcard in origin")
        _validate_host(host)
        if scheme == "http" and host not in _LOCAL_HTTP_HOSTS:
            raise ValueError(
                "HTTP origins are allowed only for localhost or 127.0.0.1"
            )
        canonical_host = "[{}]".format(host) if ":" in host else host

    origin = "{}://{}".format(scheme, canonical_host)
    if port is not None:
        origin += ":{}".format(port)
    return origin


def _normalize_domains(domains: Optional[Iterable[str]]) -> List[str]:
    if domains is None:
        return []
    if isinstance(domains, (str, bytes)):
        raise ValueError("Allowed domains must be a list of origins")

    normalized: List[str] = []
    for domain in domains:
        origin = normalize_origin(domain)
        if origin not in normalized:
            normalized.append(origin)
    return normalized


def create_app(
    db: Session,
    site_id: int,
    name: str,
    allowed_domains: Optional[Iterable[str]],
    created_by: int,
) -> Tuple[ConnectedApp, str]:
    """Create and flush a connected app, returning its one-time secret."""
    plaintext_secret = secrets.token_urlsafe(32)
    app = ConnectedApp(
        id=secrets.token_hex(16),
        site_id=site_id,
        name=name,
        secret=_encrypt_secret(plaintext_secret),
        allowed_domains=_normalize_domains(allowed_domains),
        scopes=list(_DEFAULT_SCOPES),
        enabled=True,
        created_by=created_by,
        created_at=datetime.utcnow(),
        last_used_at=None,
    )
    db.add(app)
    db.flush()
    return app, plaintext_secret


def list_apps(db: Session, site_id: int) -> List[ConnectedApp]:
    """List connected apps belonging to one site."""
    return (
        db.query(ConnectedApp)
        .filter(ConnectedApp.site_id == site_id)
        .order_by(ConnectedApp.created_at, ConnectedApp.id)
        .all()
    )


def get_app(
    db: Session, site_id: int, app_id: str
) -> Optional[ConnectedApp]:
    """Return an app only when it belongs to the requested site."""
    return (
        db.query(ConnectedApp)
        .filter(
            ConnectedApp.site_id == site_id,
            ConnectedApp.id == app_id,
        )
        .first()
    )


def update_app(
    db: Session,
    app: ConnectedApp,
    name: Optional[str] = None,
    allowed_domains: Optional[Iterable[str]] = None,
    enabled: Optional[bool] = None,
) -> None:
    """Update supplied app fields without committing the transaction."""
    if name is not None:
        app.name = name
    if allowed_domains is not None:
        app.allowed_domains = _normalize_domains(allowed_domains)
    if enabled is not None:
        app.enabled = bool(enabled)
    db.flush()


def rotate_secret(db: Session, app: ConnectedApp) -> str:
    """Replace an app's secret and return the new plaintext value once."""
    plaintext_secret = secrets.token_urlsafe(32)
    app.secret = _encrypt_secret(plaintext_secret)
    db.flush()
    return plaintext_secret


def delete_app(db: Session, app: ConnectedApp) -> None:
    """Delete an app without committing the transaction."""
    db.delete(app)
    db.flush()


def app_secret(app: ConnectedApp) -> str:
    """Decrypt and return an app's secret for token verification."""
    plaintext = _decrypt_secret(app.secret)
    if plaintext is None:
        raise ValueError("Connected app secret could not be decrypted")
    return plaintext


def site_domains(db: Session, site_id: int) -> List[str]:
    """Return a copy of the site's allowed embedding origins."""
    row = (
        db.query(EmbedSetting)
        .filter(EmbedSetting.site_id == site_id)
        .first()
    )
    if row is None or not isinstance(row.allowed_domains, list):
        return []
    return list(row.allowed_domains)


def set_site_domains(
    db: Session, site_id: int, domains: Optional[Iterable[str]]
) -> None:
    """Upsert the site's allowed origins without committing."""
    normalized = _normalize_domains(domains)
    row = (
        db.query(EmbedSetting)
        .filter(EmbedSetting.site_id == site_id)
        .first()
    )
    if row is None:
        row = EmbedSetting(site_id=site_id, allowed_domains=normalized)
        db.add(row)
    else:
        row.allowed_domains = normalized
    db.flush()


def origin_allowed(
    origin: Optional[str], domains: Iterable[str]
) -> bool:
    """Check an origin against exact origins and HTTPS subdomain wildcards."""
    if origin is None or not isinstance(origin, str):
        return False

    try:
        candidate = normalize_origin(origin)
    except ValueError:
        return False

    parsed_origin = urlsplit(candidate)
    origin_host = parsed_origin.hostname or ""
    if "*" in origin_host:
        return False

    for domain in domains or []:
        try:
            allowed = normalize_origin(domain)
        except (TypeError, ValueError):
            continue

        if candidate == allowed:
            return True

        parsed_allowed = urlsplit(allowed)
        allowed_host = parsed_allowed.hostname or ""
        if not allowed_host.startswith("*."):
            continue
        if (
            parsed_allowed.scheme != parsed_origin.scheme
            or parsed_allowed.port != parsed_origin.port
        ):
            continue

        base_host = allowed_host[2:]
        if origin_host != base_host and origin_host.endswith(
            "." + base_host
        ):
            return True

    return False


def frame_ancestors(domains: Iterable[str]) -> str:
    """Build the CSP frame-ancestors directive for allowed origins."""
    origins = [str(domain) for domain in (domains or []) if domain]
    directive = "frame-ancestors 'self'"
    if origins:
        directive += " " + " ".join(origins)
    return directive


def purge_expired(db: Session) -> None:
    """Delete expired JWT replay-cache entries without committing."""
    now = datetime.utcnow()
    db.query(EmbedReplay).filter(EmbedReplay.expires_at <= now).delete(
        synchronize_session=False
    )
    db.flush()
