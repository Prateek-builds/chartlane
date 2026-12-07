# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent storage and small utility functions for single sign-on."""

import base64
import hashlib
import secrets
import unicodedata
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

import sqlalchemy as sa
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from chartlane.server.config import get_settings
from chartlane.server.db import Base


_PROTOCOLS = ("saml", "oidc")
_DEFAULT_NEXT = "/server#/"
_DEFAULT_LABELS = {
    "saml": "Single sign-on (SAML)",
    "oidc": "Single sign-on (OpenID Connect)",
}


class SsoSetting(Base):
    """Configuration for one SSO protocol."""

    __tablename__ = "sso_settings"

    protocol = sa.Column(sa.String(16), primary_key=True)
    enabled = sa.Column(sa.Boolean(), nullable=False, default=False)
    config = sa.Column(sa.JSON(), nullable=False, default=dict)
    updated_at = sa.Column(
        sa.DateTime(), nullable=False, default=datetime.utcnow
    )
    updated_by = sa.Column(sa.Integer(), nullable=True)


class SsoState(Base):
    """A short-lived, single-use login state."""

    __tablename__ = "sso_states"

    id = sa.Column(sa.String(64), primary_key=True)
    protocol = sa.Column(sa.String(16), nullable=False)
    data = sa.Column(sa.JSON(), nullable=False, default=dict)
    expires_at = sa.Column(sa.DateTime(), nullable=False)


class SsoReplay(Base):
    """An assertion identifier retained until the assertion expires."""

    __tablename__ = "sso_replay"

    assertion_id = sa.Column(sa.String(255), primary_key=True)
    expires_at = sa.Column(sa.DateTime(), nullable=False)


def _fernet() -> Fernet:
    """Build the SSO Fernet instance from the current server secret."""
    secret = get_settings().secret.encode("utf-8")
    digest = hashlib.sha256(b"chartlane-sso|" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _encrypt_secret(value: str) -> str:
    token = _fernet().encrypt(value.encode("utf-8")).decode("ascii")
    return "enc:" + token


def _decrypt_secret(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    if not value.startswith("enc:"):
        # Accept plaintext values from older or manually created rows. Values
        # written by save_setting are always encrypted.
        return value
    try:
        plaintext = _fernet().decrypt(value[4:].encode("ascii"))
        return plaintext.decode("utf-8")
    except (InvalidToken, TypeError, ValueError, UnicodeError):
        # Never return an undecryptable ciphertext as though it were a secret.
        return None


def get_setting(db: Session, protocol: str) -> Optional[Dict[str, Any]]:
    """Return internal settings, including a decrypted client secret."""
    row = (
        db.query(SsoSetting)
        .filter(SsoSetting.protocol == protocol)
        .first()
    )
    if row is None:
        return None

    raw_config = row.config if isinstance(row.config, dict) else {}
    config = dict(raw_config)
    if "clientSecret" in config:
        secret = _decrypt_secret(config["clientSecret"])
        if secret is None:
            config.pop("clientSecret", None)
        else:
            config["clientSecret"] = secret

    return {"enabled": bool(row.enabled), "config": config}


def save_setting(
    db: Session,
    protocol: str,
    enabled: bool,
    config: Dict[str, Any],
    user_id: Optional[int] = None,
) -> None:
    """Upsert a protocol configuration without committing the transaction."""
    row = (
        db.query(SsoSetting)
        .filter(SsoSetting.protocol == protocol)
        .first()
    )
    old_config = (
        dict(row.config)
        if row is not None and isinstance(row.config, dict)
        else {}
    )

    incoming = dict(config or {})
    new_config = {
        key: value for key, value in incoming.items() if value is not None
    }

    supplied_secret = new_config.get("clientSecret")
    if supplied_secret:
        new_config["clientSecret"] = _encrypt_secret(supplied_secret)
    else:
        # An empty or omitted secret means "keep the current secret". Do not
        # retain an empty secret when there is no previous one.
        new_config.pop("clientSecret", None)
        stored_secret = old_config.get("clientSecret")
        if isinstance(stored_secret, str) and stored_secret:
            if not stored_secret.startswith("enc:"):
                stored_secret = _encrypt_secret(stored_secret)
            new_config["clientSecret"] = stored_secret

    now = datetime.utcnow()
    if row is None:
        row = SsoSetting(
            protocol=protocol,
            enabled=bool(enabled),
            config=new_config,
            updated_at=now,
            updated_by=user_id,
        )
        db.add(row)
    else:
        row.enabled = bool(enabled)
        row.config = new_config
        row.updated_at = now
        row.updated_by = user_id

    db.flush()


def _present(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    return bool(value)


def _configured(protocol: str, config: Dict[str, Any]) -> bool:
    required = {
        "saml": ("idpSsoUrl", "idpCertificate"),
        "oidc": ("discoveryUrl", "clientId", "clientSecret"),
    }.get(protocol)
    if required is None:
        return False
    return all(_present(config.get(field)) for field in required)


def public_view(setting: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Remove secrets and expose only information suitable for the admin UI."""
    if isinstance(setting, SsoSetting):
        setting = {
            "protocol": setting.protocol,
            "enabled": setting.enabled,
            "config": setting.config,
        }
    if not setting:
        return {"enabled": False, "configured": False, "config": {}}

    raw_config = setting.get("config")
    config = dict(raw_config) if isinstance(raw_config, dict) else {}
    protocol = setting.get("protocol")
    if protocol not in _PROTOCOLS:
        # get_setting intentionally returns only enabled and config. Infer the
        # protocol for callers using that shape; distinctive OIDC fields take
        # precedence, while SAML is the safe default for an empty config.
        if "discoveryUrl" in config or "clientId" in config:
            protocol = "oidc"
        else:
            protocol = "saml"

    configured = _configured(protocol, config)
    public_config = dict(config)
    secret = public_config.pop("clientSecret", None)
    public_config["hasClientSecret"] = _present(secret)

    return {
        "enabled": bool(setting.get("enabled", False)),
        "configured": configured,
        "config": public_config,
    }


def enabled_providers(db: Session) -> List[Dict[str, Any]]:
    """Return the providers that can currently be offered on the sign-in page."""
    providers = []
    for protocol in _PROTOCOLS:
        setting = get_setting(db, protocol)
        if setting is None or not setting["enabled"]:
            continue
        config = setting["config"]
        if not _configured(protocol, config):
            continue
        providers.append(
            {
                "protocol": protocol,
                "label": config.get("label") or _DEFAULT_LABELS[protocol],
                "loginUrl": "/api/server/auth/sso/{}/login".format(protocol),
            }
        )
    return providers


def create_state(
    db: Session,
    protocol: str,
    data: Dict[str, Any],
    ttl_seconds: int = 600,
) -> str:
    """Create and flush a random, expiring login state."""
    token = secrets.token_urlsafe(32)
    row = SsoState(
        id=token,
        protocol=protocol,
        data=dict(data or {}),
        expires_at=datetime.utcnow() + timedelta(seconds=ttl_seconds),
    )
    db.add(row)
    db.flush()
    return token


def consume_state(
    db: Session, protocol: str, token: str
) -> Optional[Dict[str, Any]]:
    """Consume a valid state once, leaving invalid or expired rows untouched."""
    if not token:
        return None
    row = db.query(SsoState).filter(SsoState.id == token).first()
    if row is None or row.protocol != protocol:
        return None
    if row.expires_at <= datetime.utcnow():
        return None

    data = dict(row.data) if isinstance(row.data, dict) else {}
    db.delete(row)
    db.flush()
    return data


def remember_assertion(
    db: Session, assertion_id: str, expires_at: datetime
) -> bool:
    """Store an assertion ID, returning False when it is already known."""
    row = (
        db.query(SsoReplay)
        .filter(SsoReplay.assertion_id == assertion_id)
        .first()
    )
    if row is not None:
        return False

    db.add(SsoReplay(assertion_id=assertion_id, expires_at=expires_at))
    db.flush()
    return True


def purge_expired(db: Session) -> None:
    """Delete expired login states and replay-cache entries."""
    now = datetime.utcnow()
    db.query(SsoState).filter(SsoState.expires_at <= now).delete(
        synchronize_session=False
    )
    db.query(SsoReplay).filter(SsoReplay.expires_at <= now).delete(
        synchronize_session=False
    )
    db.flush()


def safe_next(value: Optional[str]) -> str:
    """Allow only a same-site absolute-path redirect target."""
    if not isinstance(value, str) or not value:
        return _DEFAULT_NEXT
    if not value.startswith("/") or value.startswith("//"):
        return _DEFAULT_NEXT
    if "\\" in value:
        return _DEFAULT_NEXT
    if any(unicodedata.category(char) == "Cc" for char in value):
        return _DEFAULT_NEXT

    try:
        parsed = urlsplit(value)
    except ValueError:
        return _DEFAULT_NEXT
    if parsed.scheme or parsed.netloc:
        return _DEFAULT_NEXT
    return value


def public_base_url(config: Dict[str, Any], request_base_url: str) -> str:
    """Prefer the configured public URL, otherwise use the request base URL."""
    public_url = (config or {}).get("publicUrl")
    if public_url:
        return str(public_url).rstrip("/")
    return request_base_url.rstrip("/")
