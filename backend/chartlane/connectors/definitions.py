# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent, server-owned definitions for connector data sources."""

from copy import deepcopy
from datetime import datetime
from typing import Any, Optional

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.server.db import Base


class ConnectDefinition(Base):
    """The stored definition and ownership metadata for one data source."""

    __tablename__ = "connect_definitions"

    id = sa.Column(sa.String(200), primary_key=True)
    site_id = sa.Column(
        sa.Integer(), nullable=False, default=0, server_default="0"
    )
    owner_id = sa.Column(
        sa.Integer(), nullable=False, default=0, server_default="0"
    )
    content = sa.Column(sa.JSON(), nullable=False)
    created_at = sa.Column(
        sa.DateTime(), nullable=False, default=datetime.utcnow
    )


def _datasource_id(datasource: dict) -> str:
    if not isinstance(datasource, dict):
        raise ValueError("datasource must be a dictionary")
    ds_id = datasource.get("id")
    if not isinstance(ds_id, str) or not ds_id.strip():
        raise ValueError("datasource must have a non-empty string id")
    if len(ds_id) > 200:
        raise ValueError("datasource id must not exceed 200 characters")
    return ds_id


def _contains_password(value: Any) -> bool:
    """Return whether a nested JSON-like value contains a password key."""
    if isinstance(value, dict):
        for key, child in value.items():
            if key == "password" or _contains_password(child):
                return True
    elif isinstance(value, (list, tuple)):
        return any(_contains_password(child) for child in value)
    return False


def _find_definition(db: Session, ds_id: str) -> Optional[ConnectDefinition]:
    return (
        db.query(ConnectDefinition)
        .filter(ConnectDefinition.id == ds_id)
        .first()
    )


def save_definition(
    db: Session, site_id: int, owner_id: int, datasource: dict
) -> None:
    """Insert or update a data source definition without committing."""
    ds_id = _datasource_id(datasource)
    if _contains_password(datasource.get("connection")):
        raise ValueError(
            "datasource connection must not contain a 'password' key"
        )

    content = deepcopy(datasource)
    row = _find_definition(db, ds_id)
    if row is None:
        row = ConnectDefinition(
            id=ds_id,
            site_id=int(site_id or 0),
            owner_id=int(owner_id or 0),
            content=content,
        )
        db.add(row)
    else:
        row.site_id = int(site_id or 0)
        row.owner_id = int(owner_id or 0)
        row.content = content
    db.flush()


def load_definition(db: Session, ds_id: str) -> Optional[dict]:
    """Load a definition's ownership and an independent copy of its content."""
    row = _find_definition(db, ds_id)
    if row is None:
        return None
    return {
        "site_id": int(row.site_id or 0),
        "owner_id": int(row.owner_id or 0),
        "content": deepcopy(row.content),
    }


def delete_definition(
    db: Session, ds_id: str, owner_id: Optional[int] = None
) -> bool:
    """Delete a definition without committing, optionally checking its owner."""
    row = _find_definition(db, ds_id)
    if row is None:
        return False
    if owner_id is not None and row.owner_id != owner_id:
        return False
    db.delete(row)
    db.flush()
    return True


__all__ = [
    "ConnectDefinition",
    "delete_definition",
    "load_definition",
    "save_definition",
]
