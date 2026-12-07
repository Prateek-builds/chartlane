# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Editing and publishing connector-backed published data sources."""

from typing import Any, Dict, Tuple

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, ServerRoute, current, get_db
from chartlane.connectors import model_sql, pool_versions
from chartlane.connectors.secretstore import delete_secret, put_secret
from chartlane.server import content_publish
from chartlane.server.content_common import KINDS, load_item
from chartlane.server.content_read import get_content


router = APIRouter(route_class=ServerRoute)
_DATASOURCE = KINDS["datasource"]


def _mapping(value: Any) -> Dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _port(value: Any) -> Any:
    if isinstance(value, bool):
        return 0
    if isinstance(value, (int, str)):
        return value
    return 0


def _options(value: Any) -> Dict[str, Any]:
    return dict(value) if isinstance(value, dict) else {}


def _list(value: Any) -> list:
    return list(value) if isinstance(value, list) else []


def _extract(value: Any) -> Dict[str, str]:
    raw = _mapping(value)
    return {
        "mode": _text(raw.get("mode")) or "full",
        "key": _text(raw.get("key")),
    }


def _connector_kind(content: Any) -> str:
    if not isinstance(content, dict):
        raise HTTPException(
            status_code=400,
            detail="not a connector data source",
        )
    kind = content.get("kind")
    if not isinstance(kind, str) or not kind.strip():
        raise HTTPException(
            status_code=400,
            detail="not a connector data source",
        )
    return kind.strip()


def _credentials_mode(value: Any) -> str:
    return value if value in ("embedded", "prompt") else "embedded"


def _initial_sql(connection: Dict[str, Any]) -> str:
    value = connection.get("initial_sql")
    if value is None:
        value = connection.get("initialSql")
    return _text(value)


def _public_connection(value: Any) -> Dict[str, Any]:
    """Return a connection without its secret reference or secret material."""
    connection = _mapping(value)
    return {
        "host": _text(connection.get("host")),
        "port": _port(connection.get("port")),
        "database": _text(connection.get("database")),
        "schema": _text(connection.get("schema")),
        "identity": _text(connection.get("identity")),
        "initialSql": _initial_sql(connection),
        "options": _options(connection.get("options")),
        "credentials": _credentials_mode(connection.get("credentials")),
        "hasCredentials": bool(connection.get("secret_ref")),
        "user": "",
    }


def _stored_connection(
    value: Any,
    secret_ref: str,
    previous: Any = None,
) -> Dict[str, Any]:
    """Rebuild one keyed model connection, retaining its existing secret."""
    connection = _mapping(value)
    old = _mapping(previous)
    stored: Dict[str, Any] = {
        "host": _text(connection.get("host")),
        "port": _port(connection.get("port")),
        "database": _text(connection.get("database")),
        "schema": _text(connection.get("schema")),
        "secret_ref": secret_ref,
        "identity": _text(connection.get("identity")),
        "initial_sql": _initial_sql(connection),
        "options": _options(connection.get("options")),
        "credentials": _credentials_mode(connection.get("credentials")),
    }
    kind = _text(connection.get("kind")) or _text(old.get("kind"))
    if kind:
        stored["kind"] = kind
    return stored


def _validate_model(model: Any) -> None:
    if not isinstance(model, dict):
        raise HTTPException(
            status_code=422,
            detail="model must be an object",
        )
    try:
        model_sql.validate_model_sql(model)
    except Exception as exc:
        detail = str(exc) or "invalid model"
        raise HTTPException(status_code=422, detail=detail) from exc


def _draft(item: Any, content: Dict[str, Any]) -> Dict[str, Any]:
    """Serialize content without exposing stored credential material."""
    kind = _connector_kind(content)
    connection = _mapping(content.get("connection"))

    draft: Dict[str, Any] = {
        "id": item.id,
        "name": item.name,
        "projectId": item.project_id,
        "revision": item.current_revision,
        "kind": kind,
        "connection": _public_connection(connection),
        "table": _text(content.get("table")),
        "customSql": _text(content.get("custom_sql")),
        "parameters": _list(content.get("parameters")),
        "mode": _text(content.get("mode")) or "live",
        "extract": _extract(content.get("extract")),
        "filters": _list(content.get("filters")),
    }

    if "model" in content:
        draft["model"] = content.get("model")
    if "model" in content or "connections" in content:
        draft["connections"] = {
            str(key): _public_connection(value)
            for key, value in _mapping(content.get("connections")).items()
        }
    return draft


def _build_content(
    draft: Any,
    secret_ref: str,
    old_content: Any = None,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Rebuild the stored content envelope from the public draft shape."""
    kind = _connector_kind(draft)
    connection = _mapping(draft.get("connection"))
    table = _text(draft.get("table"))
    custom_sql = _text(draft.get("customSql"))

    content: Dict[str, Any] = {
        "kind": kind,
        "connection": {
            "host": _text(connection.get("host")),
            "port": _port(connection.get("port")),
            "database": _text(connection.get("database")),
            "schema": _text(connection.get("schema")),
            "secret_ref": secret_ref,
            "identity": _text(connection.get("identity")),
            "initial_sql": _initial_sql(connection),
            "options": _options(connection.get("options")),
            "credentials": _credentials_mode(
                connection.get("credentials")
            ),
        },
        "parameters": _list(draft.get("parameters")),
        "mode": _text(draft.get("mode")) or "live",
        "extract": _extract(draft.get("extract")),
        "filters": _list(draft.get("filters")),
    }
    if table:
        content["table"] = table
    else:
        content["custom_sql"] = custom_sql

    if "model" in draft:
        model = draft.get("model")
        _validate_model(model)
        content["model"] = model

    if "model" in draft or "connections" in draft:
        old = _mapping(old_content)
        old_connections = _mapping(old.get("connections"))
        incoming_connections = draft.get("connections")
        if not isinstance(incoming_connections, dict):
            incoming_connections = old_connections

        stored_connections: Dict[str, Any] = {}
        for key, value in incoming_connections.items():
            previous = _mapping(old_connections.get(key))
            old_secret_ref = _text(previous.get("secret_ref"))
            stored_connections[str(key)] = _stored_connection(
                value,
                old_secret_ref,
                previous,
            )
        content["connections"] = stored_connections

    return content, connection


def _store_new_credentials(
    db: Session,
    cur: Current,
    content: Dict[str, Any],
    connection: Dict[str, Any],
) -> bool:
    """Store newly supplied credentials and return whether they were set."""
    user = _text(connection.get("user"))
    password = _text(connection.get("password"))
    if not user and not password:
        return False

    secret_ref = put_secret(
        db,
        cur.site.id,
        cur.user.id,
        user,
        password,
    )
    content["connection"]["secret_ref"] = secret_ref
    return True


def _store_new_connection_credentials(
    db: Session,
    cur: Current,
    content: Dict[str, Any],
    draft: Any,
) -> list:
    """Store replacement credentials for keyed model connections.

    Connections returned by the public draft contain neither a password nor a
    secret reference. Their existing secret_ref was therefore retained while
    building content. Only an explicitly supplied user or password replaces it.
    The returned old references are candidates for post-publish deletion.
    """
    stored_connections = content.get("connections")
    if not isinstance(stored_connections, dict):
        return []

    incoming_connections = _mapping(_mapping(draft).get("connections"))
    replaced_refs = []
    for key, stored_connection in stored_connections.items():
        if not isinstance(stored_connection, dict):
            continue
        incoming = _mapping(incoming_connections.get(key))
        user = _text(incoming.get("user"))
        password = _text(incoming.get("password"))
        if not user and not password:
            continue

        old_secret_ref = _text(stored_connection.get("secret_ref"))
        stored_connection["secret_ref"] = put_secret(
            db,
            cur.site.id,
            cur.user.id,
            user,
            password,
        )
        if old_secret_ref:
            replaced_refs.append(old_secret_ref)
    return replaced_refs


def _content_secret_refs(content: Dict[str, Any]) -> set:
    refs = set()
    main_ref = _text(_mapping(content.get("connection")).get("secret_ref"))
    if main_ref:
        refs.add(main_ref)
    for connection in _mapping(content.get("connections")).values():
        ref = _text(_mapping(connection).get("secret_ref"))
        if ref:
            refs.add(ref)
    return refs


def _delete_replaced_secrets(
    db: Session,
    replaced_refs: list,
    content: Dict[str, Any],
) -> None:
    """Delete replaced secrets that are not shared by a retained connection."""
    active_refs = _content_secret_refs(content)
    for ref in sorted(set(replaced_refs)):
        if ref and ref not in active_refs:
            delete_secret(db, ref)


def _comment(body: Dict[str, Any]) -> str:
    return _text(body.get("comment"))


def _load_current(
    db: Session,
    cur: Current,
    item_id: int,
) -> Tuple[Any, Dict[str, Any]]:
    item = load_item(db, cur, _DATASOURCE, item_id, need="Write")
    content = get_content(db, cur, _DATASOURCE, item_id)
    _connector_kind(content)
    return item, content


@router.get("/published/{id}")
def read_published_datasource(
    id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    item, content = _load_current(db, cur, id)
    return {"draft": _draft(item, content)}


@router.post("/published/{id}/revision")
def publish_datasource_revision(
    id: int,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    item, old_content = _load_current(db, cur, id)
    old_connection = _mapping(old_content.get("connection"))
    old_secret_ref = _text(old_connection.get("secret_ref"))

    content, draft_connection = _build_content(
        body.get("draft"),
        old_secret_ref,
        old_content,
    )
    credentials_replaced = _store_new_credentials(
        db,
        cur,
        content,
        draft_connection,
    )
    replaced_secret_refs = _store_new_connection_credentials(
        db,
        cur,
        content,
        body.get("draft"),
    )
    if credentials_replaced and old_secret_ref:
        replaced_secret_refs.append(old_secret_ref)

    published, _created = content_publish.publish(
        db,
        cur,
        _DATASOURCE,
        {
            "projectId": item.project_id,
            "name": item.name,
            "content": content,
            "overwrite": True,
            "comment": _comment(body),
            "connectionType": content["kind"],
        },
    )

    # Delete only after the new revision has been successfully built. If
    # publishing fails, the request transaction rolls back the new secrets too.
    _delete_replaced_secrets(db, replaced_secret_refs, content)

    response = {
        "id": published.id,
        "revision": published.current_revision,
    }

    # resolve_datasource uses published-<id> for runtime pools, while the
    # credentials API accepts pub-<id>. Invalidate both across every pod.
    pool_versions.bump(db, "published-%s" % id)
    pool_versions.bump(db, "pub-%s" % id)
    db.commit()
    return response


@router.post("/published")
def publish_new_datasource(
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    content, draft_connection = _build_content(body.get("draft"), "")
    _store_new_credentials(db, cur, content, draft_connection)
    _store_new_connection_credentials(
        db,
        cur,
        content,
        body.get("draft"),
    )

    published, _created = content_publish.publish(
        db,
        cur,
        _DATASOURCE,
        {
            "projectId": body.get("projectId"),
            "name": body.get("name"),
            "content": content,
            "overwrite": False,
            "comment": _comment(body),
            "connectionType": content["kind"],
        },
    )
    return {
        "id": published.id,
        "revision": published.current_revision,
    }
