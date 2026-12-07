# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import datasource fields, calculations, groups, bins, sets, and hierarchies."""

from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Mapping, Optional, Tuple

from lxml import etree

from .cond_sets import parse_computed_set
from .formula import rename_refs
from .formatspec import parse_format


_CALC_CLASSES = {"tableau", "categorical-bin", "bin"}
_USER_UI_BUILDER = "{http://www.tableausoftware.com/xml/user}ui-builder"


def _local_name(name: Optional[str]) -> str:
    if not name:
        return ""
    name = name.strip()
    if len(name) >= 2 and name.startswith("[") and name.endswith("]"):
        return name[1:-1].replace("]]", "]")
    return name


def _bracket_parts(reference: Optional[str]) -> List[str]:
    """Read a simple possibly-qualified bracketed reference."""
    text = (reference or "").strip()
    parts: List[str] = []
    pos = 0
    while pos < len(text):
        if text[pos] == ".":
            pos += 1
            continue
        if text[pos] != "[":
            return []
        pos += 1
        chars: List[str] = []
        closed = False
        while pos < len(text):
            if text[pos] == "]":
                if pos + 1 < len(text) and text[pos + 1] == "]":
                    chars.append("]")
                    pos += 2
                    continue
                pos += 1
                closed = True
                break
            chars.append(text[pos])
            pos += 1
        if not closed:
            return []
        parts.append("".join(chars))
        if pos < len(text) and text[pos] != ".":
            return []
    return parts


def _reference_name(reference: Optional[str]) -> str:
    parts = _bracket_parts(reference)
    return parts[-1] if parts else _local_name(reference)


def _field_name(reference: Optional[str], field_names: Mapping[str, str]) -> str:
    local = _reference_name(reference)
    return field_names.get(local, local)


def _is_true(value: Optional[str]) -> bool:
    return bool(value and value.lower() == "true")


def _calculation(column: etree._Element) -> Optional[etree._Element]:
    for calculation in column.findall("calculation"):
        if calculation.get("class") in _CALC_CLASSES:
            return calculation
    return None


def _is_set(group: etree._Element) -> bool:
    return (
        group.get(_USER_UI_BUILDER) == "filter-group"
        or group.get("user:ui-builder") == "filter-group"
    )


def _literal_text(value: Optional[str]) -> str:
    text = (value or "").strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ("'", '"'):
        quote = text[0]
        return text[1:-1].replace(quote * 2, quote)
    return text


def _record_text(record: Optional[etree._Element], tag: str) -> Optional[str]:
    return record.findtext(tag) if record is not None else None


def _aliases(column: Optional[etree._Element]) -> Dict[str, str]:
    aliases: Dict[str, str] = {}
    if column is not None:
        for alias in column.findall("aliases/alias"):
            key = alias.get("key")
            if key is not None:
                aliases[_literal_text(key)] = alias.get("value") or ""
    return aliases


def _geo(*elements: Optional[etree._Element]) -> Optional[str]:
    for element in elements:
        if element is None:
            continue
        role = element.get("semantic-role") or element.findtext("semantic-role")
        if not role or not role.strip():
            continue
        role = role.strip()
        if role.startswith("[") and "]" in role:
            role = role[1:role.index("]")]
        else:
            role = role.split(".", 1)[0].strip("[]")
        return role.lower() or None
    return None


def _field(
    local: str,
    column: Optional[etree._Element],
    record: Optional[etree._Element],
) -> Dict[str, Any]:
    datatype = column.get("datatype") if column is not None else None
    role = column.get("role") if column is not None else None
    caption = column.get("caption") if column is not None else None
    field: Dict[str, Any] = {
        "caption": caption or local,
        "role": role or "dimension",
        "type": datatype or _record_text(record, "local-type"),
        "hidden": column is not None and _is_true(column.get("hidden")),
        "remote": _record_text(record, "remote-name") or local,
        "aliases": _aliases(column),
    }
    if column is not None:
        format_spec = parse_format(column.get("default-format"))
        if format_spec is not None:
            field["format"] = format_spec
    geo = _geo(column, record)
    if geo is not None:
        field["geo"] = geo
    return field


def _number(text: str) -> Any:
    try:
        value = Decimal(text.strip())
    except (InvalidOperation, ValueError):
        return text
    if not value.is_finite():
        return text
    if value == value.to_integral_value():
        return int(value)
    return float(value)


def _is_zero(value: str) -> bool:
    try:
        return Decimal(value.strip()) == 0
    except (InvalidOperation, ValueError):
        return False


def _parameter_caption(reference: str, params: Mapping[str, str]) -> Optional[str]:
    parts = _bracket_parts(reference)
    if len(parts) >= 2 and parts[-2] == "Parameters":
        return params.get(parts[-1], parts[-1])
    if len(parts) == 1:
        return params.get(parts[0], parts[0])
    return None


def _plain_members(group: etree._Element) -> Optional[Tuple[str, List[str], bool]]:
    """Return level, member literals, and exclusion for a plain member set."""
    filters = group.findall("groupfilter")
    exclude = False
    level: Optional[str] = None

    if len(filters) == 1 and filters[0].get("function") in ("union", "except"):
        root = filters[0]
        if any(child.tag != "groupfilter" for child in root):
            return None
        exclude = root.get("function") == "except"
        members: List[etree._Element] = []
        for child in root.findall("groupfilter"):
            function = child.get("function")
            if function == "member":
                members.append(child)
            elif exclude and function == "level-members" and len(child) == 0:
                child_level = child.get("level")
                if not child_level or (level is not None and level != child_level):
                    return None
                level = child_level
            else:
                return None
    elif filters and all(item.get("function") == "member" for item in filters):
        members = filters
    else:
        return None

    if not members:
        return None

    values: List[str] = []
    for member in members:
        member_level = member.get("level")
        value = member.get("member")
        if (
            member.get("function") != "member"
            or len(member) != 0
            or not member_level
            or value is None
        ):
            return None
        if level is None:
            level = member_level
        elif level != member_level:
            return None
        values.append(value)

    if level is None:
        return None
    return level, values, exclude


def parse_fields(
    ds_el: etree._Element,
    report: Any,
    ds_id: str,
    ctx: Dict[str, Any],
) -> Dict[str, Any]:
    internal = ds_el.get("name") or ds_el.get("formatted-name") or ""
    ds_caption = (
        ctx.get("ds_captions", {}).get(internal)
        or ds_el.get("caption")
        or internal
    )
    field_names = ctx.get("field_names", {}).get(internal, {})
    params = ctx.get("params", {})

    columns: List[Tuple[str, etree._Element]] = []
    columns_by_name: Dict[str, etree._Element] = {}
    for column in ds_el.findall("column"):
        local = _local_name(column.get("name"))
        if not local:
            continue
        columns.append((local, column))
        columns_by_name.setdefault(local, column)

    # Physical captions must never be substituted into formula text. Group,
    # bin, and set names remain renameable even though they are not calcs.
    calc_mapping: Dict[str, str] = {}
    for local, column in columns:
        if _calculation(column) is not None and column.get("param-domain-type") is None:
            calc_mapping[local] = field_names.get(
                local, column.get("caption") or local
            )
    for group in ds_el.findall("group"):
        if _is_set(group):
            local = _local_name(group.get("name"))
            if local:
                calc_mapping[local] = field_names.get(
                    local, group.get("caption") or local
                )

    records: Dict[str, etree._Element] = {}
    order: List[str] = []
    for record in ds_el.iter("metadata-record"):
        if record.get("class") != "column":
            continue
        local = _local_name(record.findtext("local-name"))
        if local and local not in records:
            records[local] = record
            order.append(local)

    ordered_seen = set(order)
    for local, _column in columns:
        if local not in ordered_seen:
            ordered_seen.add(local)
            order.append(local)

    fields: Dict[str, Dict[str, Any]] = {}
    for local in order:
        column = columns_by_name.get(local)
        if local in calc_mapping:
            continue
        if column is not None and column.get("param-domain-type") is not None:
            continue
        fields[local] = _field(local, column, records.get(local))

    calcs: List[Dict[str, Any]] = []
    groups: List[Dict[str, Any]] = []
    bins: List[Dict[str, Any]] = []

    for local, column in columns:
        calculation = _calculation(column)
        if calculation is None or column.get("param-domain-type") is not None:
            continue

        name = column.get("caption") or local
        calc_class = calculation.get("class")
        entry_name = "{}/{}".format(ds_caption, name)

        if calc_class == "tableau":
            calc: Dict[str, Any] = {
                "datasource": ds_id,
                "name": name,
                "internalName": local,
                "formula": rename_refs(
                    calculation.get("formula") or "", calc_mapping, params
                ),
                "datatype": column.get("datatype"),
                "role": column.get("role") or "dimension",
                "type": column.get("type") or "nominal",
                "hidden": _is_true(column.get("hidden")),
            }
            format_spec = parse_format(column.get("default-format"))
            if format_spec is not None:
                calc["format"] = format_spec
            calcs.append(calc)
            report.ensure("calc", entry_name)

        elif calc_class == "categorical-bin":
            members: Dict[str, List[str]] = {}
            for bin_el in calculation.findall("bin"):
                label = _literal_text(bin_el.get("value"))
                values = [
                    _literal_text(value_el.text)
                    for value_el in bin_el.findall("value")
                ]
                members.setdefault(label, []).extend(values)
            groups.append({
                "name": name,
                "field": _field_name(calculation.get("column"), field_names),
                "members": members,
                "includeOther": any(
                    _is_true(calculation.get(attr))
                    for attr in ("include-other", "includeOther")
                ),
            })
            report.ensure("group", entry_name)

        elif calc_class == "bin":
            size_text = calculation.get("size") or "1"
            size_param = _parameter_caption(size_text, params)
            bin_spec: Dict[str, Any] = {
                "name": name,
                "field": _field_name(calculation.get("formula"), field_names),
                "size": None if size_param is not None else _number(size_text),
                "sizeParam": size_param,
            }
            peg_text = calculation.get("peg") or "0"
            if not _is_zero(peg_text):
                bin_spec["peg"] = _number(peg_text)
            bins.append(bin_spec)
            report.ensure("bin", entry_name)

    sets: List[Dict[str, Any]] = []
    for group in ds_el.findall("group"):
        if not _is_set(group):
            continue
        local = _local_name(group.get("name"))
        name = group.get("caption") or local
        entry_name = "{}/{}".format(ds_caption, name)
        members = _plain_members(group)
        if local and members is None:
            computed = parse_computed_set(group, ctx)       # top N / condition sets: kept as definitions for the engine
            if computed is not None:
                sets.append(computed)
                report.ensure("set", entry_name)
                continue
        if not local or members is None:
            report.add(
                "set",
                entry_name,
                "red",
                code="set_not_supported",
                message="Only sets defined by a plain member list are supported.",
            )
            continue

        level, values, exclude = members
        sets.append({
            "name": name,
            "field": _field_name(level, field_names),
            "members": [_literal_text(value) for value in values],
            "exclude": exclude,
        })
        report.ensure("set", entry_name)

    for common in ds_el.findall("folders-common"):
        for folder in common.iter("folder"):
            name = folder.get("name") or ""
            report.add(
                "folder",
                "{}/{}".format(ds_caption, name),
                "amber",
                code="folders_not_mapped",
                message="display folders are not imported",
            )

    hierarchies: List[Dict[str, Any]] = []
    for path in ds_el.findall("drill-paths/drill-path"):
        name = path.get("name") or ""
        levels = []
        for field_el in path.findall("field"):
            local = _local_name(field_el.text)
            if local:
                levels.append(field_names.get(local, local))
        hierarchies.append({"name": name, "levels": levels})
        report.ensure("hierarchy", "{}/{}".format(ds_caption, name))

    return {
        "fields": fields,
        "calcs": calcs,
        "hierarchies": hierarchies,
        "groups": groups,
        "bins": bins,
        "sets": sets,
    }
