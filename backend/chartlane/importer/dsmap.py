# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Convert importer data sources into ChartLane engine connection descriptions."""

import re
from typing import Any, Dict, List, Optional


_PARAMETER_REFERENCE = re.compile(r"<\[Parameters\]\.\[([^\]]+)\]>")
_LIVE_KINDS = {"exasol", "trino", "mysql", "postgres"}
_JOIN_TYPES = {"inner": "INNER", "left": "LEFT", "right": "RIGHT", "full": "FULL"}


def _ensure_importer_compatibility() -> None:
    """Support importer packages which predate the ``spilled`` package field.

    Some M13 package versions do not define ``Package.spilled``, although the
    corresponding converter reads it unconditionally.  An empty mapping is the
    correct default for packages without spilled files.
    """
    try:
        from chartlane.importer.package import Package
    except ImportError:
        return
    if hasattr(Package, "spilled"):
        return
    try:
        Package.spilled = {}
    except (AttributeError, TypeError):
        # The datasource mapping itself does not depend on this optional
        # compatibility adjustment.
        return


_ensure_importer_compatibility()


def _without_brackets(value: Any) -> Optional[str]:
    """Remove Tableau identifier brackets without otherwise rewriting text."""
    if value is None:
        return None
    return str(value).replace("[", "").replace("]", "")


def _custom_sql(text: Any) -> Optional[str]:
    if text is None:
        return None
    return _PARAMETER_REFERENCE.sub(
        lambda match: "<Parameters.%s>" % match.group(1), str(text)
    )


def _initial_sql_text(value: Any) -> Optional[str]:
    if isinstance(value, dict):
        text = value.get("text")
    else:
        text = value
    return str(text) if text else None


def _join_side(side: Any, label: str) -> str:
    if isinstance(side, dict):
        value = side.get("table") or side.get("name")
    else:
        value = side
    rendered = _without_brackets(value)
    if not rendered:
        raise ValueError("join %s relation has no table or name" % label)
    return rendered


def _join_sql(join: Dict[str, Any]) -> str:
    join_kind = str(join.get("type") or "inner").lower()
    if join_kind not in _JOIN_TYPES:
        raise ValueError("join type %s cannot be moved" % join_kind)

    left = _join_side(join.get("left"), "left")
    right = _join_side(join.get("right"), "right")
    conditions: List[str] = []
    for pair in join.get("on") or []:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise ValueError("join condition must contain a left and right expression")
        left_expr = _without_brackets(pair[0])
        right_expr = _without_brackets(pair[1])
        if not left_expr or not right_expr:
            raise ValueError("join condition has an empty expression")
        conditions.append("%s = %s" % (left_expr, right_expr))

    if not conditions:
        raise ValueError("join relation has no join conditions")
    return "SELECT * FROM %s %s JOIN %s ON %s" % (
        left,
        _JOIN_TYPES[join_kind],
        right,
        " AND ".join(conditions),
    )


def to_engine_description(
    importer_ds: Dict[str, Any],
    calcs: Optional[List[Dict[str, Any]]] = None,
    parameters: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Map one importer datasource to the description consumed by chartlane.data.run.

    Calculations and parameter definitions are published separately, so the
    optional ``calcs`` and ``parameters`` arguments do not alter the connection.
    """
    del calcs, parameters

    name = importer_ds.get("name") or ""
    connection = importer_ds.get("connection") or {}
    kind = connection.get("kind")

    if kind == "extract":
        extract = importer_ds.get("extract") or {}
        return {
            "name": name,
            "kind": "extract",
            "extract": {"parquet": extract.get("parquet")},
        }

    if kind not in _LIVE_KINDS:
        raise ValueError("data source kind %s cannot be moved" % kind)

    raw_port = connection.get("port")
    port = int(raw_port) if raw_port not in (None, "") else None

    database = connection.get("dbname") or ""
    if kind == "trino":
        database = connection.get("catalog") or database

    initial_sql = _initial_sql_text(importer_ds.get("initialSql"))
    if initial_sql:
        identity = "initial_sql"
    elif kind == "trino":
        identity = "impersonate"
    else:
        identity = "none"

    relation = importer_ds.get("relation") or {}
    relation_type = relation.get("type")
    table: Optional[str] = None
    custom_sql: Optional[str] = None

    if relation_type == "table":
        table = _without_brackets(relation.get("table"))
    elif relation_type == "custom_sql":
        custom_sql = _custom_sql(relation.get("sql"))
    elif relation_type == "join":
        custom_sql = _join_sql(relation.get("join") or {})
    elif relation_type:
        raise ValueError("relation type %s cannot be moved" % relation_type)

    description: Dict[str, Any] = {
        "name": name,
        "kind": kind,
        "connection": {
            "host": connection.get("server") or "",
            "port": port,
            "database": database,
            "schema": connection.get("schema") or "",
            "secret_ref": None,
            "options": {},
            "identity": identity,
            "initial_sql": initial_sql,
        },
        "table": table,
        "custom_sql": custom_sql,
    }

    ex = importer_ds.get("extract")
    if (
        connection.get("mode") == "extract"
        and kind != "extract"
        and isinstance(ex, dict)
        and ex.get("enabled")
    ):
        mode = ex.get("mode") or "full"
        extract_description: Dict[str, Any] = {"enabled": True, "mode": mode}
        if mode == "incremental" and ex.get("key"):
            extract_description["key"] = ex["key"]
        description["extract"] = extract_description

    return description
