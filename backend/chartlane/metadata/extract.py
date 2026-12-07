# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Extract workbook, datasource, calculation, sheet, and dashboard metadata."""

import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    from chartlane.metadata.extract_parse import formula_refs, tables_of_relation
except ImportError:
    # Keep the module usable in minimal source trees where the parser helper
    # module is not present. Full installations use extract_parse directly.
    def formula_refs(formula: str) -> List[str]:
        if not isinstance(formula, str) or not formula:
            return []
        code = _mask_formula_non_code(formula)
        code = _PARAMETER_RE.sub(lambda match: " " * len(match.group(0)), code)
        refs: List[str] = []
        seen = set()
        for match in _BRACKET_RE.finditer(code):
            ref = match.group(1)
            if not ref or ref.lower() == "parameters" or ref in seen:
                continue
            seen.add(ref)
            refs.append(ref)
        return refs

    def tables_of_relation(relation: Any) -> List[str]:
        if not isinstance(relation, dict):
            return []
        kind = relation.get("type")
        if kind == "table":
            return _table_name(relation.get("table"))
        if kind == "custom_sql":
            return _sql_table_names(relation.get("sql"))
        if kind == "join":
            join = relation.get("join")
            if not isinstance(join, dict):
                return []
            names = tables_of_relation(join.get("left"))
            names.extend(tables_of_relation(join.get("right")))
            return _unique_strings(names)
        return []


__all__ = [
    "WorkbookMeta",
    "analyze_workbook",
    "formula_refs",
    "tables_of_relation",
]

_ROLE_ORDER = (
    "columns",
    "rows",
    "color",
    "size",
    "shape",
    "angle",
    "label",
    "detail",
    "path",
    "tooltip",
    "filter",
    "sort",
)
_MARK_ROLES = ("color", "size", "shape", "angle", "label", "detail", "path", "tooltip")
_PARAMETER_RE = re.compile(
    r"\[Parameters\]\s*\.\s*\[([^\]]+)\]", re.IGNORECASE
)
_BRACKET_RE = re.compile(r"\[([^\]]+)\]")
_TABLE_PART_RE = re.compile(
    r"\[([^\]]+)\]|\"([^\"]+)\"|`([^`]+)`|([A-Za-z0-9_$#]+)"
)


def _mask_formula_non_code(formula: str) -> str:
    """Replace strings and comments with spaces while preserving offsets."""
    chars = list(formula)
    length = len(formula)
    index = 0

    def blank(start: int, end: int) -> None:
        for position in range(start, end):
            if chars[position] not in "\r\n":
                chars[position] = " "

    while index < length:
        char = formula[index]
        if char == "'":
            start = index
            index += 1
            while index < length:
                if formula[index] == "'":
                    if index + 1 < length and formula[index + 1] == "'":
                        index += 2
                        continue
                    index += 1
                    break
                if formula[index] == "\\" and index + 1 < length:
                    index += 2
                else:
                    index += 1
            blank(start, index)
            continue
        if formula.startswith("//", index):
            start = index
            index += 2
            while index < length and formula[index] not in "\r\n":
                index += 1
            blank(start, index)
            continue
        if formula.startswith("/*", index):
            start = index
            end = formula.find("*/", index + 2)
            index = length if end == -1 else end + 2
            blank(start, index)
            continue
        index += 1
    return "".join(chars)


def _unique_strings(values: Iterable[Any]) -> List[str]:
    result: List[str] = []
    seen = set()
    for value in values:
        if not isinstance(value, str) or not value or value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


def _table_name(value: Any) -> List[str]:
    if not isinstance(value, str) or not value.strip():
        return []
    parts: List[str] = []
    for match in _TABLE_PART_RE.finditer(value.strip()):
        part = next(
            (group for group in match.groups() if group is not None), None
        )
        if part:
            parts.append(part)
    return [".".join(parts)] if parts else []


def _sql_table_names(sql: Any) -> List[str]:
    if not isinstance(sql, str) or not sql.strip():
        return []
    cleaned = re.sub(r"<\s*Parameters\.[^>]+>", "NULL", sql)
    names: List[str] = []
    try:
        import sqlglot
        from sqlglot import exp

        for expression in sqlglot.parse(cleaned):
            if expression is None:
                continue
            for table in expression.find_all(exp.Table):
                parts: List[str] = []
                for attribute in ("catalog", "db"):
                    part = getattr(table, attribute, "")
                    if part:
                        parts.append(str(part))
                if table.name:
                    parts.append(str(table.name))
                if parts:
                    names.append(".".join(parts))
        if names:
            return _unique_strings(names)
    except Exception:
        pass

    identifier = (
        r"(?:\[[^\]]+\]|\"[^\"]+\"|`[^`]+`|"
        r"[A-Za-z_][A-Za-z0-9_$#]*)"
    )
    qualified = identifier + r"(?:\s*\.\s*" + identifier + r"){0,2}"
    pattern = re.compile(
        r"\b(?:FROM|JOIN)\s+(" + qualified + r")", re.IGNORECASE
    )
    for match in pattern.finditer(cleaned):
        names.extend(_table_name(match.group(1)))
    return _unique_strings(names)


class WorkbookMeta:
    """Plain container for extracted workbook metadata."""

    def __init__(self, data: dict):
        self.data = data

    def to_dict(self) -> dict:
        return self.data


def _parameter_refs(formula: str) -> List[str]:
    if not formula:
        return []
    code = _mask_formula_non_code(formula)
    return _unique_strings(
        match.group(1) for match in _PARAMETER_RE.finditer(code)
    )


def _safe_formula_refs(formula: str) -> List[str]:
    try:
        refs = formula_refs(formula)
    except Exception:
        return []
    if isinstance(refs, (list, tuple)):
        return list(refs)
    return []


def _safe_tables(relation: Any) -> List[str]:
    if not isinstance(relation, dict):
        relation = None
    try:
        tables = tables_of_relation(relation)
    except Exception:
        return []
    if isinstance(tables, (list, tuple)):
        return list(tables)
    return []


def _pill_values(value: Any) -> List[Any]:
    if isinstance(value, dict):
        return [value]
    if isinstance(value, (list, tuple)):
        return list(value)
    return []


def _field_name(pill: Any) -> Optional[str]:
    if not isinstance(pill, dict):
        return None
    field = pill.get("field")
    if isinstance(field, str) and field:
        return field
    return None


def _fields_used(sheet: Dict[str, Any]) -> Dict[str, List[str]]:
    roles_by_field: Dict[str, set] = {}

    def add(role: str, value: Any) -> None:
        for pill in _pill_values(value):
            field = _field_name(pill)
            if field is None:
                continue
            roles_by_field.setdefault(field, set()).add(role)

    add("columns", sheet.get("columns"))
    add("rows", sheet.get("rows"))
    marks = sheet.get("marks")
    if isinstance(marks, dict):
        for role in _MARK_ROLES:
            add(role, marks.get(role))
    add("filter", sheet.get("filters"))
    for flt in sheet.get("filters") or []:   # a tuples filter lists its dimensions in "fields"
        if isinstance(flt, dict):
            add("filter", [e if isinstance(e, dict) else {"field": e} for e in flt.get("fields") or []])
    add("sort", sheet.get("sort"))

    return {
        field: [role for role in _ROLE_ORDER if role in roles]
        for field, roles in roles_by_field.items()
    }


def _named_entries(raw: Any) -> List[Tuple[str, Dict[str, Any]]]:
    entries: List[Tuple[str, Dict[str, Any]]] = []
    if isinstance(raw, dict):
        for name, value in raw.items():
            if isinstance(name, str):
                entries.append((name, value if isinstance(value, dict) else {}))
    elif isinstance(raw, (list, tuple)):
        for value in raw:
            if not isinstance(value, dict):
                continue
            name = value.get("name")
            if isinstance(name, str):
                entries.append((name, value))
    return entries


def _ordered_entries(
    entries: List[Tuple[str, Dict[str, Any]]], order: Any
) -> List[Tuple[str, Dict[str, Any]]]:
    if not isinstance(order, (list, tuple)):
        return entries
    positions: Dict[str, int] = {}
    for name in order:
        if isinstance(name, str) and name not in positions:
            positions[name] = len(positions)
    if not positions:
        return entries
    default = len(positions)
    return sorted(
        entries, key=lambda entry: positions.get(entry[0], default)
    )


def _dashboard_sheet_names(dashboard: Dict[str, Any]) -> List[str]:
    raw_zones = dashboard.get("zones")
    zones: List[Dict[str, Any]] = []
    if isinstance(raw_zones, dict):
        for zone_id, value in raw_zones.items():
            if not isinstance(value, dict):
                continue
            zone = value
            if "id" not in zone:
                zone = dict(zone)
                zone["id"] = zone_id
            zones.append(zone)
    elif isinstance(raw_zones, (list, tuple)):
        zones = [zone for zone in raw_zones if isinstance(zone, dict)]
    if not zones:
        return []

    id_to_index: Dict[Any, int] = {}
    for index, zone in enumerate(zones):
        zone_id = zone.get("id")
        if zone_id is None:
            continue
        try:
            if zone_id not in id_to_index:
                id_to_index[zone_id] = index
        except TypeError:
            continue

    def child_index(child: Any) -> Optional[int]:
        try:
            return id_to_index.get(child)
        except TypeError:
            return None

    has_parent = set()
    for zone in zones:
        children = zone.get("children")
        if not isinstance(children, (list, tuple)):
            continue
        for child in children:
            index = child_index(child)
            if index is not None:
                has_parent.add(index)

    roots = [index for index in range(len(zones)) if index not in has_parent]
    start = roots[0] if roots else 0
    names: List[str] = []
    visited = set()

    def walk(index: int) -> None:
        if index in visited:
            return
        visited.add(index)
        zone = zones[index]
        if zone.get("type") == "sheet":
            sheet_name = zone.get("sheet")
            if isinstance(sheet_name, str) and sheet_name:
                names.append(sheet_name)
        children = zone.get("children")
        if not isinstance(children, (list, tuple)):
            return
        for child in children:
            next_index = child_index(child)
            if next_index is not None:
                walk(next_index)

    walk(start)
    return names


def analyze_workbook(
    content: dict, workbook_id=None, name=""
) -> WorkbookMeta:
    if not isinstance(content, dict):
        content = {}
    order = content.get("order")

    datasources: List[Dict[str, Any]] = []
    raw_datasources = content.get("datasources")
    if isinstance(raw_datasources, (list, tuple)):
        for datasource in raw_datasources:
            if not isinstance(datasource, dict):
                continue
            connection = datasource.get("connection")
            kind = (
                connection.get("kind") if isinstance(connection, dict) else None
            )
            fields: List[Dict[str, Any]] = []
            raw_fields = datasource.get("fields")
            if isinstance(raw_fields, (list, tuple)):
                for field in raw_fields:
                    if isinstance(field, dict):
                        fields.append(
                            {
                                "name": field.get("name"),
                                "datatype": field.get("datatype"),
                                "role": field.get("role"),
                            }
                        )
            published = datasource.get("published")
            datasources.append(
                {
                    "id": datasource.get("id"),
                    "name": datasource.get("name"),
                    "connectionKind": kind or "",
                    "tables": _safe_tables(datasource.get("relation")),
                    "fields": fields,
                    "published": published if isinstance(published, dict) else None,
                }
            )

    calcs: List[Dict[str, Any]] = []
    raw_calcs = content.get("calcs")
    if isinstance(raw_calcs, (list, tuple)):
        for calc in raw_calcs:
            if not isinstance(calc, dict):
                continue
            raw_formula = calc.get("formula")
            formula = raw_formula if isinstance(raw_formula, str) else ""
            calcs.append(
                {
                    "datasource": calc.get("datasource"),
                    "name": calc.get("name"),
                    "formula": formula,
                    "datatype": calc.get("datatype"),
                    "role": calc.get("role"),
                    "refs": _safe_formula_refs(formula),
                    "parameters": _parameter_refs(formula),
                }
            )

    sheets: List[Dict[str, Any]] = []
    sheet_entries = _ordered_entries(
        _named_entries(content.get("sheets")), order
    )
    for sheet_name, sheet in sheet_entries:
        sheets.append(
            {
                "name": sheet_name,
                "datasource": sheet.get("datasource"),
                "fieldsUsed": _fields_used(sheet),
            }
        )

    dashboards: List[Dict[str, Any]] = []
    dashboard_entries = _ordered_entries(
        _named_entries(content.get("dashboards")), order
    )
    for dashboard_name, dashboard in dashboard_entries:
        dashboards.append(
            {
                "name": dashboard_name,
                "sheets": _dashboard_sheet_names(dashboard),
            }
        )

    return WorkbookMeta(
        {
            "workbook": {"id": workbook_id, "name": name},
            "datasources": datasources,
            "calcs": calcs,
            "sheets": sheets,
            "dashboards": dashboards,
        }
    )
