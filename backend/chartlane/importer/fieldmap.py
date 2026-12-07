# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Field renaming and unknown-field diagnostics for imported workbooks."""

import difflib
from typing import Any, Dict, Iterator, List, Mapping, Optional, Set

from chartlane.importer.formula import rename_refs


def _rename_keys(value: Dict[Any, Any], mapping: Mapping[str, str]) -> None:
    items = list(value.items())
    renamed = [
        (mapping.get(key, key) if isinstance(key, str) else key, item)
        for key, item in items
    ]
    if any(new_key != key for (key, _), (new_key, _) in zip(items, renamed)):
        value.clear()
        value.update(renamed)


def apply_field_map(
    workbook: Dict[str, Any], mapping: Mapping[str, str]
) -> Dict[str, Any]:
    """Rename field references in place, leaving object and calculation names alone."""
    if not mapping:
        return workbook

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            for key, value in list(node.items()):
                if key in ("format", "marksCards") and isinstance(value, dict):
                    _rename_keys(value, mapping)
                if key in ("field", "dimension") and isinstance(value, str):
                    node[key] = mapping.get(value, value)
                elif key in ("fields", "levels") and isinstance(value, list):
                    value[:] = [
                        mapping.get(item, item) if isinstance(item, str) else item
                        for item in value
                    ]
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    datasources = workbook.get("datasources") or []
    if isinstance(datasources, list):
        for datasource in datasources:
            if isinstance(datasource, dict) and isinstance(
                datasource.get("fields"), dict
            ):
                _rename_keys(datasource["fields"], mapping)

    walk(workbook)

    calcs = workbook.get("calcs") or []
    if isinstance(calcs, list):
        for calc in calcs:
            if isinstance(calc, dict) and isinstance(calc.get("formula"), str):
                calc["formula"] = rename_refs(calc["formula"], mapping, {})
    return workbook


def _scan_refs(node: Any, out: List[str]) -> None:
    """Collect field values from a sheet fragment without collecting literal values."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "field":
                if isinstance(value, str):
                    out.append(value)
                else:
                    _scan_refs(value, out)
            elif key == "fields":
                if isinstance(value, str):
                    out.append(value)
                elif isinstance(value, list):
                    for item in value:
                        if isinstance(item, str):
                            out.append(item)
                        else:
                            _scan_refs(item, out)
                else:
                    _scan_refs(value, out)
            else:
                _scan_refs(value, out)
    elif isinstance(node, list):
        for item in node:
            _scan_refs(item, out)


def _scan_section(node: Any, out: List[str], bare_strings: bool = False) -> None:
    if isinstance(node, str):
        if bare_strings:
            out.append(node)
    elif bare_strings and isinstance(node, list):
        for item in node:
            if isinstance(item, str):
                out.append(item)
            else:
                _scan_refs(item, out)
    else:
        _scan_refs(node, out)


def _sheet_refs(sheet: Dict[str, Any]) -> List[str]:
    refs: List[str] = []
    _scan_section(sheet.get("rows"), refs, True)
    _scan_section(sheet.get("columns"), refs, True)
    _scan_section(sheet.get("marks"), refs)

    filters = sheet.get("filters") or []
    if isinstance(filters, dict):
        filters = [filters]
    if isinstance(filters, list):
        for filter_item in filters:
            if not isinstance(filter_item, dict):
                _scan_section(filter_item, refs, True)
                continue
            _scan_section(filter_item.get("field"), refs, True)
            top = filter_item.get("top")
            if isinstance(top, dict):
                _scan_section(top.get("by"), refs, True)

    _scan_section(sheet.get("sort"), refs, True)
    _scan_section(sheet.get("measureValues"), refs, True)
    _scan_section(sheet.get("referenceLines"), refs, True)
    return refs


def _defined_names(value: Any) -> Iterator[str]:
    if isinstance(value, list):
        for item in value:
            if isinstance(item, str):
                yield item
            elif isinstance(item, dict) and isinstance(item.get("name"), str):
                yield item["name"]
    elif isinstance(value, dict):
        if isinstance(value.get("name"), str):
            yield value["name"]
        else:
            for key, item in value.items():
                if isinstance(key, str):
                    yield key
                if isinstance(item, dict) and isinstance(item.get("name"), str):
                    yield item["name"]


def _known_names(workbook: Dict[str, Any], columns: List[str]) -> Set[str]:
    known = set(columns)
    containers = [workbook]
    datasources = workbook.get("datasources") or []
    if isinstance(datasources, list):
        containers.extend(ds for ds in datasources if isinstance(ds, dict))
    for container in containers:
        for key in ("calcs", "parameters", "groups", "bins", "sets", "hierarchies"):
            known.update(_defined_names(container.get(key)))
    return known


def _closest_column(field: str, columns: List[str]) -> Optional[str]:
    """Find a close column, preferring prefix matches such as State/Province."""
    matches = difflib.get_close_matches(
        field, columns, n=len(columns) or 1, cutoff=0.5
    )
    if not matches:
        return None
    folded = field.casefold()
    for match in matches:
        candidate = match.casefold()
        if candidate.startswith(folded) or folded.startswith(candidate):
            return match
    return matches[0]


def unknown_fields(workbook: Dict[str, Any], columns: List[str]) -> List[dict]:
    """Report one amber entry per worksheet that references unavailable fields."""
    cols = [column for column in columns if isinstance(column, str)]
    known = _known_names(workbook, cols)
    sheets = workbook.get("sheets") or {}
    if isinstance(sheets, dict):
        sheet_items = list(sheets.items())
    elif isinstance(sheets, list):
        sheet_items = [
            (sheet.get("name", ""), sheet)
            for sheet in sheets
            if isinstance(sheet, dict)
        ]
    else:
        return []

    entries: List[dict] = []
    for sheet_name, sheet in sheet_items:
        if not isinstance(sheet, dict):
            continue
        seen: Set[str] = set()
        messages: List[str] = []
        for field in _sheet_refs(sheet):
            if field in seen:
                continue
            seen.add(field)
            if field.startswith(":") or field in known:
                continue
            closest = _closest_column(field, cols)
            if closest is not None:
                hint = "closest column: [%s] (map it with fieldMap)" % closest
            else:
                hint = "no similar column"
            messages.append(
                "field [%s] was not found in the data source; %s" % (field, hint)
            )
        if messages:
            entries.append(
                {
                    "kind": "worksheet",
                    "name": sheet_name,
                    "status": "amber",
                    "code": "unknown_field",
                    "message": "; ".join(messages),
                }
            )
    return entries
