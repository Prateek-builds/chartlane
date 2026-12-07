# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""JSON catalogue, usage, and lineage endpoints for the web UI."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, ServerRoute, get_db
from chartlane.metadata.index import search as search_index
from chartlane.metadata.lineage import (
    Graph,
    build_graph,
    usage_of_field,
    usage_of_table,
)
from chartlane.metadata.repo import any_current, load_estate
from chartlane.server.errors import NotFound


def make_router() -> APIRouter:
    """Create a catalogue router with M7's ServerError response handling."""
    return APIRouter(prefix="/api/catalog", route_class=ServerRoute)


router = make_router()


def _graph_for_request(db: Session, cur: Current) -> Graph:
    metas, datasources = load_estate(db, cur)
    return build_graph(metas, datasources)


def _bad_request(detail: str) -> HTTPException:
    """Build an HTTP 400 error rather than FastAPI's default 422 validation."""
    return HTTPException(status_code=400, detail=detail)


@router.get("/search")
def catalog_search(
    q: str = "",
    type: Optional[str] = None,
    limit: int = 50,
    db: Session = Depends(get_db),
    cur: Current = Depends(any_current),
) -> Dict[str, Any]:
    """Search only the metadata readable by the current user."""
    types: Optional[List[str]] = None
    if type is not None and type.strip():
        # The UI supplies one type; accepting comma-separated values as well
        # keeps this endpoint convenient for other clients.
        types = [
            value.strip().lower()
            for value in type.split(",")
            if value.strip()
        ]

    graph = _graph_for_request(db, cur)
    return {"results": search_index(graph, q, types=types, limit=limit)}


@router.get("/lineage")
def catalog_lineage(
    node: str,
    direction: str = "upstream",
    depth: Optional[int] = None,
    db: Session = Depends(get_db),
    cur: Current = Depends(any_current),
) -> Dict[str, Any]:
    """Return a node and the connected lineage subgraph in one direction."""
    normalized_direction = direction.strip().lower()
    if normalized_direction not in ("upstream", "downstream"):
        raise _bad_request("direction must be 'upstream' or 'downstream'")
    if depth is not None and depth < 0:
        raise _bad_request("depth must be greater than or equal to zero")

    graph = _graph_for_request(db, cur)
    try:
        start = graph.node(node)
    except KeyError:
        start = None
    if start is None:
        raise NotFound("Metadata node not found")

    if normalized_direction == "upstream":
        nodes = graph.upstream(node, depth)
    else:
        nodes = graph.downstream(node, depth)

    selected_ids = {str(start.get("id", node))}
    selected_ids.update(str(item["id"]) for item in nodes)
    edges = [
        dict(edge)
        for edge in graph.edges()
        if str(edge.get("from")) in selected_ids
        and str(edge.get("to")) in selected_ids
    ]

    return {"node": start, "nodes": nodes, "edges": edges}


@router.get("/usage")
def catalog_usage(
    table: Optional[str] = None,
    field: Optional[str] = None,
    datasource: Optional[str] = None,
    db: Session = Depends(get_db),
    cur: Current = Depends(any_current),
) -> Dict[str, Any]:
    """Report the workbooks, sheets, and dashboards using a table or field."""
    has_table = table is not None and bool(table.strip())
    has_field = field is not None and bool(field.strip())

    if not has_table and not has_field:
        raise _bad_request("Either table or field must be provided")
    if has_table and has_field:
        raise _bad_request("Provide either table or field, not both")

    graph = _graph_for_request(db, cur)
    if has_table:
        reports = usage_of_table(graph, table)
    else:
        reports = usage_of_field(graph, field, datasource=datasource)

    return {"reports": reports}


__all__ = ["make_router", "router"]
