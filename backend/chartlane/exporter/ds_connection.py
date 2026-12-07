# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export ChartLane datasource connections, relations, extracts, and field metadata."""

import re
from typing import Any, Dict, List, Optional

from lxml import etree


_PARAMETER_REFERENCE = re.compile(r"<\[Parameters\]\.\[([^\]]+)\]>")
_KIND_CLASSES = {
    "exasol": "exasol",
    "trino": "trino",
    "mysql": "mysql",
    "postgres": "postgres",
    "published": "sqlproxy",
}
_JOIN_TYPES = {
    "left": "left-outer",
    "right": "right-outer",
    "full": "full-outer",
}


def _value(info: Dict[str, Any], *names: str) -> Any:
    for name in names:
        if name in info and info[name] is not None:
            return info[name]
    return None


def _connection_class(ds: Dict[str, Any]) -> str:
    connection = ds.get("connection") or {}
    raw = connection.get("class")
    raw_text = "" if raw is None else str(raw)
    kind = connection.get("kind")
    published = ds.get("published") or {}

    if published.get("name") or published.get("path"):
        return raw_text if raw_text.lower() == "sqlproxy" else "sqlproxy"
    if kind == "extract":
        # Static extracts are deliberately reconnected as Hyper extracts.  An
        # origin connection, by contrast, has kind exasol/trino/mysql/postgres.
        if raw_text.lower() == "hyper":
            return raw_text
        return "hyper"
    if raw is not None:
        return raw_text
    return _KIND_CLASSES.get(kind, str(kind or ""))


def _named_connection_name(ctx: Any, ds: Dict[str, Any], raw_class: str) -> str:
    internal = ctx.ds_internal.get(ds.get("id"), "federated.connection")
    suffix = internal.rsplit(".", 1)[-1]
    prefix = raw_class.lower() or "connection"
    return "%s.%s" % (prefix, suffix)


def _apply_connection_attributes(
    element: etree._Element, ds: Dict[str, Any]
) -> None:
    """Write attributes parsed by importer.connections on the real connection."""
    connection = ds.get("connection") or {}
    element.set("class", _connection_class(ds))
    for name in ("server", "port", "dbname", "schema", "username"):
        value = connection.get(name, "")
        element.set(name, "" if value is None else str(value))

    warehouse = connection.get("warehouse")
    if warehouse is not None:
        element.set("warehouse", str(warehouse))
    if "catalog" in connection and connection["catalog"] is not None:
        element.set("catalog", str(connection["catalog"]))

    initial = ds.get("initialSql") or {}
    text = initial.get("text")
    if text is not None and str(text).strip():
        # In particular, do not put this on the federated outer connection.
        element.set("one-time-sql", str(text))


def _internal_custom_sql(ctx: Any, sql: str) -> str:
    def replace(match: re.Match) -> str:
        caption = match.group(1)
        internal = ctx.param_internal.get(caption, caption)
        return "<[Parameters].[" + internal + "]>"

    return _PARAMETER_REFERENCE.sub(replace, sql)


def _relation_element(
    ctx: Any, relation: Optional[Dict[str, Any]], connection_name: Optional[str]
) -> etree._Element:
    relation = relation or {"type": "table", "table": None}
    rel_type = str(relation.get("type") or "table").lower()
    element = etree.Element("relation")
    element.set("type", rel_type)
    if connection_name:
        element.set("connection", connection_name)

    if rel_type == "custom_sql" or rel_type == "text":
        element.set("type", "text")
        element.text = _internal_custom_sql(ctx, str(relation.get("sql") or ""))
        return element

    if rel_type == "join":
        join = relation.get("join") or {}
        join_type = str(join.get("type") or "inner").lower()
        element.set("join", _JOIN_TYPES.get(join_type, join_type))

        clause = etree.SubElement(element, "clause")
        clause.set("type", "join")
        for pair in join.get("on") or []:
            if len(pair) < 2:
                continue
            expression = etree.SubElement(clause, "expression")
            expression.set("op", "=")
            left = etree.SubElement(expression, "expression")
            left.set("op", str(pair[0]))
            right = etree.SubElement(expression, "expression")
            right.set("op", str(pair[1]))

        element.append(
            _relation_element(ctx, join.get("left"), connection_name)
        )
        element.append(
            _relation_element(ctx, join.get("right"), connection_name)
        )
        return element

    if rel_type == "union":
        # The importer intentionally retains only this visible union stub.
        return element

    table = relation.get("table")
    if table is not None:
        element.set("table", str(table))
        name = relation.get("name")
        if not name:                                       # a table relation needs a name (the importer uses it as the table id)
            name = str(table).split(".")[-1].strip("[]")
        element.set("name", str(name))
    return element


def _unbracket(name: str) -> str:
    if len(name) >= 2 and name.startswith("[") and name.endswith("]"):
        return name[1:-1]
    return name


def _metadata_records(ctx: Any, ds: Dict[str, Any]) -> etree._Element:
    records = etree.Element("metadata-records")
    fields = ds.get("fields") or {}

    for default_ordinal, (key, raw_info) in enumerate(fields.items(), 1):
        info = raw_info if isinstance(raw_info, dict) else {}
        local = _value(info, "local", "localName", "local-name", "local_name")
        local_name = str(key if local is None else local)

        remote = _value(
            info, "remote", "remoteName", "remote-name", "remote_name", "name"
        )
        remote_name = _unbracket(local_name) if remote is None else str(remote)

        local_type = _value(
            info,
            "type",
            "localType",
            "local-type",
            "local_type",
            "dataType",
            "datatype",
        )
        if local_type is None and isinstance(raw_info, str):
            local_type = raw_info
        if local_type is None:
            local_type = "string"

        ordinal = _value(info, "ordinal")
        if ordinal is None:
            ordinal = default_ordinal

        record = etree.SubElement(records, "metadata-record")
        record.set("class", "column")
        etree.SubElement(record, "remote-name").text = remote_name
        etree.SubElement(record, "local-name").text = local_name
        etree.SubElement(record, "ordinal").text = str(ordinal)
        etree.SubElement(record, "local-type").text = str(local_type)

    return records


def _add_relation_and_metadata(
    ctx: Any,
    element: etree._Element,
    ds: Dict[str, Any],
    connection_name: Optional[str],
) -> None:
    element.append(
        _relation_element(ctx, ds.get("relation"), connection_name)
    )
    element.append(_metadata_records(ctx, ds))


def connection_element(ctx: Any, ds: Dict[str, Any]) -> etree._Element:
    """Build the federated connection understood by importer.connections."""
    outer = etree.Element("connection")
    outer.set("class", "federated")

    raw_class = _connection_class(ds)
    name = _named_connection_name(ctx, ds, raw_class)
    caption = (
        ds.get("caption")
        or ds.get("name")
        or (ds.get("connection") or {}).get("dbname")
        or raw_class
        or "connection"
    )

    named_connections = etree.SubElement(outer, "named-connections")
    named = etree.SubElement(named_connections, "named-connection")
    named.set("caption", str(caption))
    named.set("name", name)
    inner = etree.SubElement(named, "connection")
    _apply_connection_attributes(inner, ds)

    _add_relation_and_metadata(ctx, outer, ds, name)
    return outer


def extract_element(ctx: Any, ds: Dict[str, Any]) -> Optional[etree._Element]:
    extract = ds.get("extract")
    if not extract:
        return None

    element = etree.Element("extract")
    enabled = bool(extract.get("enabled", True))
    element.set("enabled", "true" if enabled else "false")
    element.set("count", "-1")
    element.set("units", "records")

    connection = etree.SubElement(element, "connection")
    connection.set("class", "hyper")
    hyper = extract.get("hyper")
    connection.set("dbname", "" if hyper is None else str(hyper))

    if extract.get("mode") == "incremental":
        refresh = etree.SubElement(element, "refresh")
        key = extract.get("key")
        if key:
            key_text = str(key)
            if not (
                key_text.startswith("[") and key_text.endswith("]")
            ):
                key_text = "[" + key_text + "]"
            refresh.set("increment-key", key_text)
        refresh.set("incremental-updates", "true")

    return element


def published_elements(ctx: Any, ds: Dict[str, Any]) -> List[etree._Element]:
    published = ds.get("published") or {}
    if not (published.get("name") or published.get("path")):
        return []

    repository = etree.Element("repository-location")
    name = published.get("name")
    if name is not None:
        repository.set("id", str(name))
    path = published.get("path")
    repository.set("path", "" if path is None else str(path))
    revision = published.get("revision")
    if revision is not None:
        repository.set("revision", str(revision))

    connection_info = ds.get("connection") or {}
    # A published server can originally have been derived from derived-from
    # while the sqlproxy connection itself had an empty server attribute.
    if published.get("server") and not connection_info.get("server"):
        repository.set(
            "derived-from", "http://" + str(published["server"]) + "/"
        )

    connection = etree.Element("connection")
    _apply_connection_attributes(connection, ds)
    connection.set("class", "sqlproxy")
    _add_relation_and_metadata(ctx, connection, ds, None)
    return [repository, connection]
