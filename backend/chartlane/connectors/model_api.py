# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Preview API for physical joins, unions, and logical relationships."""

from typing import Any, Dict, Optional, Set

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from chartlane.api.data import get_caller
from chartlane.api.server_guard import CREATOR_ROLES, Caller, require_role
from chartlane.connectors.connect_common import (
    ConnectionIn,
    clean_error,
    connector_for,
)
from chartlane.connectors.federation import federated_preview, relationship_preview
from chartlane.connectors.model_sql import validate_model_sql
from chartlane.connectors.secrets import resolve_secret


router = APIRouter()

_SENSITIVE_OPTIONS = frozenset(
    (
        "password",
        "passwd",
        "pwd",
        "passphrase",
        "secret",
        "token",
        "api_key",
        "apikey",
    )
)


class ModelPreviewRequest(BaseModel):
    model: Dict[str, Any]
    connections: Dict[str, ConnectionIn]
    logicalId: Optional[str] = None
    relationshipIndex: Optional[int] = None
    limit: int = 100


def _credential_values(connections: Dict[str, ConnectionIn]) -> Set[str]:
    """Collect credentials only for sanitizing subsequent error messages."""
    values: Set[str] = set()
    for connection in connections.values():
        for value in (connection.password, connection.user):
            if value:
                values.add(str(value))
        for name, value in (connection.options or {}).items():
            if str(name).lower() in _SENSITIVE_OPTIONS and value:
                values.add(str(value))
        if connection.secretRef:
            try:
                secret = resolve_secret(connection.secretRef)
            except Exception:
                secret = None
            if isinstance(secret, dict):
                for value in secret.values():
                    if value:
                        values.add(str(value))
    return values


@router.post("/model/preview")
def preview(
    request: ModelPreviewRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        if request.limit < 1 or request.limit > 1000:
            raise ValueError("limit must be between 1 and 1000")
        if request.relationshipIndex is not None and request.logicalId:
            raise ValueError("choose either logicalId or relationshipIndex")
        validate_model_sql(request.model)

        def open_connector(connection: ConnectionIn) -> Any:
            return connector_for(connection, caller.viewer)

        relationship_index = request.relationshipIndex
        if relationship_index is None and not request.logicalId and (request.model.get("relationships") or []):
            # the editor's default preview of a related model is its first related pair, not the first table alone
            relationship_index = 0
        if relationship_index is not None:
            return relationship_preview(
                request.model,
                request.connections,
                relationship_index,
                request.limit,
                open_connector,
            )

        logical_id = request.logicalId
        if not logical_id:
            logicals = request.model.get("logical") or []
            if not logicals:
                raise ValueError("model has no logical tables")
            logical_id = logicals[0]["id"]
        return federated_preview(
            request.model,
            request.connections,
            logical_id,
            request.limit,
            open_connector,
        )
    except Exception as error:
        detail = clean_error(
            error, secrets=_credential_values(request.connections)
        )
        raise HTTPException(status_code=400, detail=detail) from error


__all__ = ["ModelPreviewRequest", "preview", "router"]
