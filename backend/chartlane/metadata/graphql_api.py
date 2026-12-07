# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Schema-first GraphQL API over the signed-in user's metadata catalogue."""

from pathlib import Path
from typing import Any, Dict, List, Optional

from ariadne import ObjectType, QueryType, graphql, make_executable_schema
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from chartlane.api.server_deps import ServerRoute, get_db
from chartlane.metadata.extract import formula_refs, tables_of_relation
from chartlane.metadata.graph import build_graph
from chartlane.metadata.index import search as search_index
from chartlane.metadata.repo import load_item_info, any_current, load_estate


query = QueryType()
workbook, sheet, dashboard, published, datasource, table, column, field, calc = [
    ObjectType(name)
    for name in (
        "Workbook", "Sheet", "Dashboard", "PublishedDatasource",
        "Datasource", "Table", "Column", "Field", "CalculatedField",
    )
]


def _same(left: Any, right: Any) -> bool:
    return left is not None and right is not None and str(left) == str(right)


def _node(graph: Any, node_id: str) -> Optional[Dict[str, Any]]:
    try:
        return graph.node(node_id)
    except Exception:
        return None


def _walk(
    graph: Any, node_id: str, direction: str, depth: Optional[int] = None
) -> List[Dict[str, Any]]:
    try:
        method = graph.upstream if direction == "upstream" else graph.downstream
        return list(method(node_id, depth=depth))
    except Exception:
        return []


def _key(obj: Dict[str, Any]) -> str:
    """Return the datasource portion of a scoped graph node id."""
    kind = obj.get("kind")
    node_id = str(obj.get("id", ""))
    prefix = "{}:".format(kind)
    if not kind or not node_id.startswith(prefix):
        return ""
    body = node_id[len(prefix):]
    if kind == "datasource":
        return body
    suffix = ":" + str(obj.get("name", ""))
    if body.endswith(suffix):
        return body[:-len(suffix)]
    return body.split(":", 1)[0]


def _name_rows(
    rows: List[Dict[str, Any]], name: Optional[str]
) -> List[Dict[str, Any]]:
    if name is None:
        return list(rows)
    folded = str(name).casefold()
    return [
        row for row in rows
        if folded in str(row.get("name", "")).casefold()
    ]


def _usage_list(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, dict):
        return list(value or [])
    rows = []
    for name, roles in value.items():
        if roles is None:
            role_list = []
        elif isinstance(roles, (list, tuple)):
            role_list = list(roles)
        else:
            role_list = [roles]
        rows.append({"name": name, "roles": role_list})
    return rows


class View:
    """Request-local indexes over the graph and extracted workbook metadata."""

    def __init__(self, graph: Any, metas: List[Any], datasources: List[dict]):
        self.graph = graph
        self.workbooks: List[Dict[str, Any]] = []
        self.wb_by_id: Dict[str, Dict[str, Any]] = {}
        self.sheets: Dict[str, Dict[str, Any]] = {}
        self.dashboards: Dict[str, Dict[str, Any]] = {}
        self.sources: List[Dict[str, Any]] = []
        self.by_key: Dict[str, Dict[str, Any]] = {}
        self.published: List[Dict[str, Any]] = []

        for meta in metas:
            data = meta.to_dict() if hasattr(meta, "to_dict") else meta
            if not isinstance(data, dict):
                continue
            wb = dict(data.get("workbook") or {})
            wb["_sources"], wb["_sheets"], wb["_dashboards"] = [], [], []
            wb["_calcs"] = [
                raw for raw in data.get("calcs") or []
                if isinstance(raw, dict)
            ]
            self.workbooks.append(wb)
            self.wb_by_id[str(wb.get("id"))] = wb

            for raw in data.get("datasources") or []:
                if not isinstance(raw, dict):
                    continue
                key = "w{}.{}".format(wb.get("id"), raw.get("id"))
                ds = dict(raw)
                node = _node(graph, "datasource:" + key)
                if node:
                    ds.update(node)
                else:
                    ds["id"] = "datasource:" + key
                ds.update(kind="datasource", _wb=wb, _raw=raw)
                wb["_sources"].append(ds)
                self.sources.append(ds)
                self.by_key[key] = ds

            # Graph nodes intentionally contain only lineage information in
            # some graph implementations. Add calculation metadata needed by
            # the API and by formula-based catalogue search.
            for raw in wb["_calcs"]:
                key = "w{}.{}".format(wb.get("id"), raw.get("datasource"))
                node = _node(
                    graph, "calc:{}:{}".format(key, raw.get("name"))
                )
                if node is not None:
                    for attr in ("formula", "refs", "datatype", "role"):
                        if raw.get(attr) is not None:
                            node[attr] = raw[attr]

            for raw in data.get("sheets") or []:
                node_id = "sheet:{}:{}".format(wb.get("id"), raw.get("name"))
                ref = raw.get("datasource")
                source = next(
                    (
                        ds for ds in wb["_sources"]
                        if _same(ds["_raw"].get("id"), ref)
                        or ds.get("name") == ref
                    ),
                    None,
                )
                if source is None and len(wb["_sources"]) == 1:
                    source = wb["_sources"][0]
                value = dict(
                    raw, id=node_id, kind="sheet", workbook=wb.get("id"),
                    _wb=wb, _ds=source,
                )
                wb["_sheets"].append(value)
                self.sheets[node_id] = value

            for raw in data.get("dashboards") or []:
                node_id = "dashboard:{}:{}".format(
                    wb.get("id"), raw.get("name")
                )
                value = dict(
                    raw, id=node_id, kind="dashboard",
                    workbook=wb.get("id"), _wb=wb,
                )
                value["_sheets"] = []
                for item in raw.get("sheets") or []:
                    if isinstance(item, dict):
                        name = item.get("name") or item.get("sheet")
                    else:
                        name = item
                    if not name:
                        continue
                    sheet_id = "sheet:{}:{}".format(wb.get("id"), name)
                    value["_sheets"].append(
                        self.sheets.get(
                            sheet_id,
                            {
                                "id": sheet_id, "kind": "sheet",
                                "name": name, "_wb": wb,
                            },
                        )
                    )
                wb["_dashboards"].append(value)
                self.dashboards[node_id] = value

        for raw in datasources or []:
            key = "pub-{}".format(raw.get("id"))
            value = dict(raw)
            node = _node(graph, "datasource:" + key)
            if node:
                value.update(node)
            else:
                value["id"] = "datasource:" + key
            value.update(kind="datasource", _raw=raw)
            self.published.append(value)
            self.by_key[key] = value

    def find_wb(self, ref: Any) -> Optional[Dict[str, Any]]:
        if ref is None:
            return None
        text = str(ref)
        if text.startswith("workbook:"):
            text = text[len("workbook:"):]
        return self.wb_by_id.get(text)

    def wb_for(self, node: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        kind = node.get("kind")
        node_id = str(node.get("id", ""))
        if kind == "workbook" and ":" in node_id:
            return self.find_wb(node_id.split(":", 1)[1])
        if node.get("workbook") is not None:
            return self.find_wb(node.get("workbook"))
        if kind in ("sheet", "dashboard") and ":" in node_id:
            return self.find_wb(node_id.split(":", 1)[1].split(":", 1)[0])
        key = _key(node)
        if key.startswith("w") and "." in key:
            return self.find_wb(key[1:].split(".", 1)[0])
        return None

    def calc_raw(self, node: Dict[str, Any]) -> Dict[str, Any]:
        wb = self.wb_for(node)
        rows = [
            raw for raw in (wb or {}).get("_calcs", [])
            if raw.get("name") == node.get("name")
        ]
        for raw in rows:
            scope = "w{}.{}".format(
                (wb or {}).get("id"), raw.get("datasource")
            )
            if scope == _key(node):
                return raw
        return rows[0] if len(rows) == 1 else {}

    def source_for(self, node: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        key = _key(node)
        return self.by_key.get(key) or _node(self.graph, "datasource:" + key)

    def children(self, ds: Dict[str, Any], kind: str) -> List[Dict[str, Any]]:
        key = _key(ds)
        nodes = [n for n in self.graph.nodes(kind) if _key(n) == key]
        if nodes or kind == "calc":
            return nodes
        raw = ds.get("_raw") or ds
        content = raw.get("content") or {}
        if not isinstance(content, dict):
            content = {}
        if kind == "field":
            items = raw.get("fields")
            if items is None:
                items = content.get("fields", [])
            return [
                dict(
                    item, id="field:{}:{}".format(key, item.get("name")),
                    kind="field",
                )
                for item in items or [] if isinstance(item, dict)
            ]
        if kind != "table":
            return []
        names = raw.get("tables")
        if names is None:
            relation = content.get("relation")
            if relation is None and content.get("table") is not None:
                relation = {"type": "table", "table": content.get("table")}
            if relation is None and content.get("custom_sql") is not None:
                relation = {
                    "type": "custom_sql", "sql": content.get("custom_sql")
                }
            names = tables_of_relation(relation) if relation else []
        return [
            {"id": "table:{}:{}".format(key, name), "kind": "table", "name": name}
            for name in names or []
        ]


def _sheet_value(ctx: View, obj: Dict[str, Any]) -> Dict[str, Any]:
    return ctx.sheets.get(str(obj.get("id")), obj)


def _dashboard_value(ctx: View, obj: Dict[str, Any]) -> Dict[str, Any]:
    return ctx.dashboards.get(str(obj.get("id")), obj)


def _walk_resolver(kind: str, direction: str, depth: Optional[int] = None):
    def resolve(obj: Dict[str, Any], info: Any) -> List[Dict[str, Any]]:
        nodes = _walk(
            info.context.graph, str(obj.get("id")), direction, depth=depth
        )
        return [node for node in nodes if node.get("kind") == kind]
    return resolve


def _calc_references(obj: Dict[str, Any], info: Any) -> List[str]:
    raw = info.context.calc_raw(obj)
    refs = raw.get("refs")
    if refs is None:
        refs = obj.get("refs")
    if refs is None:
        refs = obj.get("references")
    formula = obj.get("formula") or raw.get("formula") or ""
    if refs is None:
        refs = formula_refs(formula)
    return [refs] if isinstance(refs, str) else list(refs or [])


def _column_table(obj: Dict[str, Any], info: Any) -> Optional[Dict[str, Any]]:
    upstream = _walk(info.context.graph, str(obj.get("id")), "upstream", depth=1)
    found = next((n for n in upstream if n.get("kind") == "table"), None)
    if found is not None:
        return found
    source = info.context.source_for(obj)
    tables = info.context.children(source, "table") if source else []
    return tables[0] if tables else None


@query.field("workbooks")
def resolve_workbooks(obj, info, filter=None, first=None, after=None):
    rows = _name_rows(info.context.workbooks, filter)
    if after is not None:
        cursor = str(after)
        for index, row in enumerate(rows):
            if cursor in (
                str(row.get("id")), "workbook:{}".format(row.get("id"))
            ):
                rows = rows[index + 1:]
                break
    if first is not None:
        rows = rows[:max(0, first)]
    return rows


@query.field("workbook")
def resolve_workbook(obj, info, id):
    return info.context.find_wb(id)


@query.field("datasources")
def resolve_datasources(obj, info):
    return info.context.sources


@query.field("publishedDatasources")
def resolve_published(obj, info):
    return info.context.published


@query.field("tables")
def resolve_tables(obj, info, name=None):
    return _name_rows(info.context.graph.nodes("table"), name)


@query.field("fields")
def resolve_fields(obj, info, name=None):
    return _name_rows(info.context.graph.nodes("field"), name)


@query.field("calculatedFields")
def resolve_calculated_fields(obj, info):
    return list(info.context.graph.nodes("calc"))


@query.field("lineage")
def resolve_lineage(obj, info, id, direction=None, depth=None):
    graph = info.context.graph
    node_id = str(id)
    if _node(graph, node_id) is None and _node(graph, "workbook:" + node_id):
        node_id = "workbook:" + node_id
    raw = getattr(direction, "value", direction) or "DOWNSTREAM"
    return _walk(
        graph, node_id,
        "upstream" if str(raw).lower() == "upstream" else "downstream",
        depth=depth,
    )


@query.field("search")
def resolve_search(obj, info, q, types=None, limit=50):
    kinds = None
    if types is not None:
        kinds = [str(getattr(item, "value", item)).lower() for item in types]
    rows = search_index(
        info.context.graph, q, types=kinds,
        limit=50 if limit is None else limit,
    )
    for row in rows:
        parent = row.get("parent")
        if not parent or parent.get("id"):
            continue
        kind = parent.get("kind") or parent.get("type")
        candidates = [
            n for n in info.context.graph.nodes(kind)
            if n.get("name") == parent.get("name")
        ]
        scoped = dict(row, kind=row.get("type"))
        row["parent"] = next(
            (
                n for n in candidates
                if kind != "datasource" or _key(n) == _key(scoped)
            ),
            candidates[0] if candidates else None,
        )
    return rows


workbook.field("id")(lambda obj, info: str(obj.get("id")))
workbook.field("sheets")(lambda obj, info: obj.get("_sheets", []))
workbook.field("dashboards")(lambda obj, info: obj.get("_dashboards", []))
workbook.field("datasources")(lambda obj, info: obj.get("_sources", []))
workbook.field("upstreamTables")(
    lambda obj, info: [
        n for n in _walk(
            info.context.graph, "workbook:{}".format(obj.get("id")), "upstream"
        ) if n.get("kind") == "table"
    ]
)
sheet.field("workbook")(
    lambda obj, info: _sheet_value(info.context, obj).get("_wb")
    or info.context.wb_for(obj)
)
sheet.field("datasource")(
    lambda obj, info: _sheet_value(info.context, obj).get("_ds")
)
sheet.field("fieldsUsed")(
    lambda obj, info: _usage_list(
        _sheet_value(info.context, obj).get("fieldsUsed")
    )
)
dashboard.field("workbook")(
    lambda obj, info: _dashboard_value(info.context, obj).get("_wb")
    or info.context.wb_for(obj)
)
dashboard.field("sheets")(
    lambda obj, info: _dashboard_value(info.context, obj).get("_sheets", [])
)
published.field("tables")(lambda obj, info: info.context.children(obj, "table"))
published.field("fields")(lambda obj, info: info.context.children(obj, "field"))
published.field("certified")(
    lambda obj, info: bool(obj.get("certified", obj.get("isCertified", False)))
)
datasource.set_alias("connectionType", "connectionKind")
datasource.field("tables")(lambda obj, info: info.context.children(obj, "table"))
datasource.field("fields")(lambda obj, info: info.context.children(obj, "field"))
datasource.field("calculatedFields")(
    lambda obj, info: info.context.children(obj, "calc")
)
datasource.field("workbook")(
    lambda obj, info: obj.get("_wb") or info.context.wb_for(obj)
)
table.field("schema")(
    lambda obj, info: obj.get("schema") or (
        str(obj.get("name", "")).rsplit(".", 1)[0]
        if "." in str(obj.get("name", "")) else None
    )
)
table.field("datasource")(lambda obj, info: info.context.source_for(obj))
table.field("columns")(_walk_resolver("column", "downstream", depth=1))
table.field("downstreamWorkbooks")(
    lambda obj, info: [
        wb for wb in (
            info.context.wb_for(n)
            for n in _walk(
                info.context.graph, str(obj.get("id")), "downstream"
            ) if n.get("kind") == "workbook"
        ) if wb is not None
    ]
)
column.field("table")(_column_table)
field.field("datasource")(lambda obj, info: info.context.source_for(obj))
field.field("isCalculated")(lambda obj, info: False)
field.field("upstreamColumns")(_walk_resolver("column", "upstream"))
field.field("downstreamSheets")(_walk_resolver("sheet", "downstream"))
calc.field("datasource")(lambda obj, info: info.context.source_for(obj))
calc.field("formula")(
    lambda obj, info: obj.get("formula")
    or info.context.calc_raw(obj).get("formula") or ""
)
calc.field("datatype")(
    lambda obj, info: obj.get("datatype")
    or info.context.calc_raw(obj).get("datatype")
)
calc.field("references")(_calc_references)
calc.field("upstreamFields")(_walk_resolver("field", "upstream"))
calc.field("downstreamSheets")(_walk_resolver("sheet", "downstream"))


from chartlane.metadata import graphql_tableau  # noqa: E402  (Tableau's Metadata API shape, M18 final-7)

schema = make_executable_schema(
    [
        Path(__file__).with_name("schema.graphql").read_text(encoding="utf-8"),
        graphql_tableau.sdl(),
    ],
    query, workbook, sheet, dashboard, published, datasource, table, column,
    field, calc,
    *graphql_tableau.bindables(),
)


async def graphql_endpoint(
    request: Request,
    db=Depends(get_db),
    cur=Depends(any_current),
):
    try:
        payload = await request.json()
    except Exception:
        payload = None
    if not isinstance(payload, dict) or not isinstance(payload.get("query"), str):
        return JSONResponse(
            {"errors": [{"message": "Invalid GraphQL request"}]}, status_code=400
        )
    variables = payload.get("variables")
    if variables is not None and not isinstance(variables, dict):
        return JSONResponse(
            {"errors": [{"message": "Variables must be an object"}]},
            status_code=400,
        )

    metas, datasources = load_estate(db, cur)
    graph = build_graph(metas, datasources)
    context = View(graph, metas, datasources or [])
    context.info = load_item_info(db, cur)
    data = {"query": payload["query"], "variables": variables or {}}
    if payload.get("operationName") is not None:
        data["operationName"] = payload["operationName"]
    _, result = await graphql(schema, data, context_value=context)
    return JSONResponse(result, status_code=200)


def build_router() -> APIRouter:
    api_router = APIRouter(route_class=ServerRoute)
    api_router.add_api_route(
        "/api/metadata/graphql", graphql_endpoint, methods=["POST"]
    )
    return api_router


router = build_router()
