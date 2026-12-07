# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Encrypted storage for connection credentials."""

import base64
import hashlib
import json
import secrets
from datetime import datetime
from typing import Dict, Optional

import sqlalchemy as sa
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from chartlane.connectors.base import SecretError
from chartlane.server.config import get_settings
from chartlane.server.db import Base


class ConnectionSecret(Base):
    """An encrypted username/password payload owned by a user."""

    __tablename__ = "connection_secrets"

    id = sa.Column(sa.String(32), primary_key=True)
    site_id = sa.Column(sa.Integer(), nullable=False)
    owner_id = sa.Column(sa.Integer(), nullable=False)
    ciphertext = sa.Column(sa.Text(), nullable=False)
    created_at = sa.Column(
        sa.DateTime(), nullable=False, default=datetime.utcnow
    )


def _fernet() -> Fernet:
    """Build the Fernet instance from the current server secret."""
    secret = get_settings().secret.encode("utf-8")
    digest = hashlib.sha256(b"chartlane-secret-store|" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _secret_id(ref: str) -> Optional[str]:
    if not isinstance(ref, str) or not ref.startswith("store:"):
        return None
    secret_id = ref[6:]
    if len(secret_id) != 32:
        return None
    if any(char not in "0123456789abcdef" for char in secret_id):
        return None
    return secret_id


def put_secret(
    db: Session,
    site_id: int,
    owner_id: int,
    user: str,
    password: str,
) -> str:
    """Encrypt credentials and return their opaque storage reference."""
    secret_id = secrets.token_hex(16)
    payload = json.dumps(
        {"user": user, "password": password},
        ensure_ascii=True,
        separators=(",", ":"),
    ).encode("utf-8")
    ciphertext = _fernet().encrypt(payload).decode("ascii")

    row = ConnectionSecret(
        id=secret_id,
        site_id=site_id,
        owner_id=owner_id,
        ciphertext=ciphertext,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return "store:" + secret_id


def get_secret(db: Session, ref: str) -> Dict[str, str]:
    """Load and decrypt credentials without exposing values in errors."""
    secret_id = _secret_id(ref)
    if secret_id is None:
        raise SecretError("Secret not found")

    row = (
        db.query(ConnectionSecret)
        .filter(ConnectionSecret.id == secret_id)
        .first()
    )
    if row is None:
        raise SecretError("Secret not found")

    try:
        plaintext = _fernet().decrypt(row.ciphertext.encode("ascii"))
        payload = json.loads(plaintext.decode("utf-8"))
    except (InvalidToken, ValueError, TypeError, UnicodeError):
        raise SecretError("Secret could not be read") from None

    if not isinstance(payload, dict):
        raise SecretError("Secret could not be read")
    user = payload.get("user")
    password = payload.get("password")
    if not isinstance(user, str) or not isinstance(password, str):
        raise SecretError("Secret could not be read")
    return {"user": user, "password": password}


def delete_secret(
    db: Session, ref: str, owner_id: Optional[int] = None
) -> bool:
    """Delete a secret, optionally requiring its owner to match."""
    secret_id = _secret_id(ref)
    if secret_id is None:
        return False

    row = (
        db.query(ConnectionSecret)
        .filter(ConnectionSecret.id == secret_id)
        .first()
    )
    if row is None:
        return False
    if owner_id is not None and row.owner_id != owner_id:
        return False

    db.delete(row)
    db.flush()
    return True


def secret_exists(db: Session, ref: str) -> bool:
    """Return whether a valid reference identifies a stored secret."""
    secret_id = _secret_id(ref)
    if secret_id is None:
        return False
    return (
        db.query(ConnectionSecret.id)
        .filter(ConnectionSecret.id == secret_id)
        .first()
        is not None
    )
