# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import Tableau datasource connections and relations (FORMAT.md section 3)."""
import re
from typing import Dict, List, Optional, Set, Tuple
from urllib.parse import parse_qs, urlsplit

from lxml import etree


_PARAM_REF = re.compile(r"<\[Parameters\]\.\[([^\]]+)\]>")
_PLACEHOLDER = re.compile(r"\[(TableauServer[A-Za-z0-9_]*)\]")
_RELATION_TAGS = ("relation", "relation-legacy")
_KINDS = {
    "exasol": "exasol", "trino": "trino", "mysql": "mysql",
    "postgres": "postgres", "sqlproxy": "published",
}
_ORIGIN_CLASSES = frozenset(("exasol", "trino", "mysql", "postgres"))
_TDE_MESSAGE = "legacy .tde extract: refresh from the source after import"
_NO_ORIGIN_MESSAGE = (
    "static extract: the workbook has no connection ChartLane can refresh it from, "
    "so the data stays a Parquet snapshot; reconnect the data source to its live "
    "database and import again, or accept the snapshot"
)


def _attr(el: Optional[etree._Element], name: str,
          default: Optional[str] = None) -> Optional[str]:
    if el is None:
        return default
    value = el.get(name)
    return default if value is None else value


def _relation_shell(kind: str, table: Optional[str] = None,
                    sql: Optional[str] = None,
                    parameters: Optional[List[str]] = None,
                    join: Optional[dict] = None) -> dict:
    return {
        "type": kind, "table": table, "sql": sql,
        "parameters": list(parameters or []), "join": join,
    }


def _child_relations(el: etree._Element) -> List[etree._Element]:
    """Direct relation children, in document order."""
    return [child for child in el if child.tag in _RELATION_TAGS]


def _choose_relation(top: Optional[etree._Element]) -> Optional[etree._Element]:
    """Prefer relation-legacy and unwrap object-model collections."""
    if top is None:
        return None
    rel = top.find("relation-legacy")
    if rel is None:
        rel = top.find("relation")
    if rel is None:
        return None

    # Normalisation can leave relation-legacy as a wrapper around the relation.
    if rel.tag == "relation-legacy" and rel.get("type") is None:
        children = _child_relations(rel)
        if children:
            rel = children[0]
    while (rel.get("type") or "").lower() == "collection":
        children = _child_relations(rel)
        if not children:
            break
        rel = children[0]
    return rel


def _relation_connection_names(rel: Optional[etree._Element]) -> List[str]:
    """Named connections used by the chosen relation, in document order."""
    names: List[str] = []
    if rel is None:
        return names
    for node in rel.iter():
        if node.tag not in _RELATION_TAGS:
            continue
        name = node.get("connection")
        if name and name not in names:
            names.append(name)
    return names


def _custom_sql(text: str, params: Dict[str, str]) -> Tuple[str, List[str]]:
    captions: List[str] = []

    def replace(match: re.Match) -> str:
        internal = match.group(1)
        # Leave an unresolved name visible rather than silently discarding it.
        caption = params.get(internal, internal)
        if caption not in captions:
            captions.append(caption)
        return "<[Parameters].[" + caption + "]>"

    return _PARAM_REF.sub(replace, text), captions


def _collect_on(expr: etree._Element, pairs: List[List[str]]) -> None:
    children = expr.findall("expression")
    if expr.get("op") == "=" and len(children) >= 2:
        left = children[0].get("op")
        right = children[1].get("op")
        if left is not None and right is not None:
            pairs.append([left, right])
        return
    for child in children:
        _collect_on(child, pairs)


def _join_on(rel: etree._Element) -> List[List[str]]:
    pairs: List[List[str]] = []
    for clause in rel.findall("clause"):
        if clause.get("type") != "join":
            continue
        for expr in clause.findall("expression"):
            _collect_on(expr, pairs)
    return pairs


def _parse_relation(rel: Optional[etree._Element], params: Dict[str, str],
                    flags: Set[str], used_params: List[str]) -> dict:
    if rel is None:
        return _relation_shell("table")

    rel_type = (rel.get("type") or "table").lower()
    if rel_type == "text":
        sql, captions = _custom_sql(rel.text or "", params)
        for caption in captions:
            if caption not in used_params:
                used_params.append(caption)
        return _relation_shell("custom_sql", sql=sql, parameters=captions)

    if rel_type == "join":
        flags.add("join_as_sql")
        children = _child_relations(rel)
        left = (_parse_relation(children[0], params, flags, used_params)
                if children else _relation_shell("table"))
        right = (_parse_relation(children[1], params, flags, used_params)
                 if len(children) > 1 else _relation_shell("table"))
        join_type = (rel.get("join") or "inner").lower()
        join_type = {
            "left-outer": "left", "right-outer": "right",
            "full-outer": "full", "outer": "full",
        }.get(join_type, join_type)
        join = {
            "type": join_type, "left": left, "right": right,
            "on": _join_on(rel),
        }
        return _relation_shell("join", join=join)

    if rel_type == "union":
        flags.add("union_not_supported")
        return _relation_shell("union")

    # Preserve unknown relation types visibly instead of treating them as tables.
    if rel_type != "table":
        return _relation_shell(rel_type, table=rel.get("table"))
    return _relation_shell("table", table=rel.get("table"))


def _published_info(ds_el: etree._Element, conn: Optional[etree._Element],
                    ds_caption: str) -> dict:
    repo = ds_el.find("repository-location")
    derived = _attr(repo, "derived-from", "") or ""
    url = urlsplit(derived) if derived else None

    path = _attr(repo, "path")
    if path is None and url is not None:
        path = url.path.rsplit("/", 1)[0]
    path = path or ""

    revision = _attr(repo, "revision")
    if not revision and url is not None:
        revision = parse_qs(url.query).get("rev", [None])[0]

    site = None
    parts = [part for part in path.split("/") if part]
    if len(parts) >= 2 and parts[0] == "t":
        site = parts[1]

    server = _attr(conn, "server", "") or ""
    if not server and url is not None:
        server = url.hostname or ""

    return {
        "name": (_attr(repo, "id") or _attr(conn, "dbname", "") or ds_caption),
        "path": path, "site": site, "server": server, "revision": revision,
    }


def _is_tde(path: str) -> bool:
    return path.strip().lower().endswith(".tde")


def parse_connection(ds_el: etree._Element, report, ds_caption: str,
                     params: Dict[str, str]) -> dict:
    """Parse a direct or federated datasource connection.

    Problem entries are datasource entries named by ``ds_caption``. The
    caller owns the datasource's ordinary green ``ensure`` entry.
    """
    top = ds_el.find("connection")
    relation_el = _choose_relation(top)
    conn = top
    flags: Set[str] = set()
    used_names = _relation_connection_names(relation_el)

    if top is not None and (top.get("class") or "").lower() == "federated":
        named = top.findall("./named-connections/named-connection")
        desired = relation_el.get("connection") if relation_el is not None else None
        if desired is None and used_names:
            desired = used_names[0]

        selected = None
        if desired is not None:
            for named_connection in named:
                if named_connection.get("name") == desired:
                    selected = named_connection.find("connection")
                    break
        if selected is None:
            for named_connection in named:
                selected = named_connection.find("connection")
                if selected is not None:
                    break
        if selected is not None:
            conn = selected

        # Older files sometimes keep the relation only on the named connection.
        if relation_el is None and conn is not None and conn is not top:
            relation_el = _choose_relation(conn)
            used_names = _relation_connection_names(relation_el)

    if len(used_names) > 1:
        flags.add("cross_connection_join")

    extract_el = ds_el.find("extract")
    extract_conn = extract_el.find("connection") if extract_el is not None else None
    if conn is None and extract_conn is not None:
        conn = extract_conn

    raw_class = _attr(conn, "class", "") or ""
    conn_class = raw_class.lower()
    is_extract = conn_class in ("hyper", "dataengine") or extract_el is not None
    keep_origin = extract_el is not None and conn_class in _ORIGIN_CLASSES
    if keep_origin:
        kind = _KINDS[conn_class]
    elif is_extract:
        kind = "extract"
    else:
        kind = _KINDS.get(conn_class, "other")

    conn_dbname = _attr(conn, "dbname", "") or ""
    extract_dbname = _attr(extract_conn, "dbname", "") or ""
    extract_paths: List[str] = []
    # Real files normally use extract/connection/@dbname. Older files also
    # put the file name directly on the extract or its connection element.
    for el in (extract_conn, extract_el):
        if el is None:
            continue
        for name in ("dbname", "filename", "file", "path"):
            value = el.get(name)
            if value and value not in extract_paths:
                extract_paths.append(value)
    if not extract_dbname and extract_paths:
        extract_dbname = extract_paths[0]

    connection = {
        "kind": kind,
        "class": raw_class,
        "server": _attr(conn, "server", "") or "",
        "port": _attr(conn, "port", "") or "",
        "dbname": conn_dbname,
        "schema": _attr(conn, "schema", "") or "",
        "username": _attr(conn, "username", "") or "",
        "mode": "extract" if is_extract else "live",
        "warehouse": _attr(conn, "warehouse"),
    }
    catalog = _attr(conn, "catalog")
    if catalog is not None:
        connection["catalog"] = catalog

    used_params: List[str] = []
    relation = _parse_relation(relation_el, params, flags, used_params)

    initial_text = _attr(conn, "one-time-sql")
    if initial_text is None and conn is not top:
        initial_text = _attr(top, "one-time-sql")
    if initial_text is None:
        initial_text = _attr(conn, "initial-sql")
    if initial_text is None and conn is not top:
        initial_text = _attr(top, "initial-sql")

    initial_sql = None
    placeholders: List[str] = []
    if initial_text is not None and initial_text.strip():
        for name in _PLACEHOLDER.findall(initial_text):
            if name not in placeholders:
                placeholders.append(name)
        initial_sql = {"text": initial_text, "placeholders": placeholders}

    published = None
    if conn_class == "sqlproxy":
        published = _published_info(ds_el, conn, ds_caption)

    extract = None
    tde = False
    if is_extract:
        # A dataengine connection itself names the old extract file. For Hyper
        # extracts, the datasource's extract element supplies the package path.
        if conn_class == "dataengine" and conn_dbname:
            hyper = conn_dbname
        else:
            hyper = extract_dbname or conn_dbname
        extract = {"hyper": hyper, "parquet": None, "tables": []}
        if keep_origin:
            refresh = extract_el.find("refresh")
            incremental = _attr(refresh, "incremental-updates") == "true"
            key = _attr(refresh, "increment-key") if incremental else None
            extract.update({
                "enabled": extract_el.get("enabled") != "false",
                "mode": "incremental" if incremental else "full",
                "key": key.replace("[", "").replace("]", "") if key else None,
            })
        tde = any(_is_tde(path)
                  for path in [hyper, conn_dbname] + extract_paths if path)

    if kind == "other":
        report.add(
            "datasource", ds_caption, "red", code="connection_unsupported",
            message="connection class %s is not supported in phase one" %
                    (conn_class or "unknown"),
        )
    if "cross_connection_join" in flags:
        report.add(
            "datasource", ds_caption, "amber", code="cross_connection_join",
            message=("the join spans several connections: it runs through federation (DuckDB), so every "
                     "connection must be reachable from ChartLane"),
        )
    if "union_not_supported" in flags:
        report.ensure("datasource", ds_caption)      # unions are imported as a model (importer/model_joins.py), no longer red
    if "join_as_sql" in flags and "cross_connection_join" not in flags:
        report.add("datasource", ds_caption, "amber", code="join_as_sql",
                   message="the join relation is imported as SQL built by ChartLane")
    if is_extract and not keep_origin:
        report.add("datasource", ds_caption, "amber", code="extract_no_origin",
                   message=_NO_ORIGIN_MESSAGE)
    if tde:
        report.add("datasource", ds_caption, "amber", code="tde_not_supported",
                   message=_TDE_MESSAGE)
    if published is not None:
        report.add(
            "datasource", ds_caption, "amber", code="published_source_reference",
            message=("published data source reference is kept; import the "
                     ".tdsx or publish it to ChartLane, then link"),
        )
    if used_params:
        report.add(
            "datasource", ds_caption, "green", code="custom_sql_parameters",
            message=("custom SQL parameter references use these captions: " +
                     ", ".join(used_params)),
        )
    if placeholders:
        report.add(
            "datasource", ds_caption, "green", code="initial_sql_placeholders",
            message=("initial SQL placeholders are kept and filled per viewer: " +
                     ", ".join("[" + name + "]" for name in placeholders)),
        )

    return {
        "connection": connection,
        "relation": relation,
        "initialSql": initial_sql,
        "published": published,
        "extract": extract,
    }
