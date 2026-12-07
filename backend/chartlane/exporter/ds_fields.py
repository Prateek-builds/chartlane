# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export datasource columns, calculations, groups, bins, sets, and hierarchies."""

from typing import Any, Dict, List, Mapping, Optional

from lxml import etree


USER_NS = "http://www.tableausoftware.com/xml/user"
_USER_UI_BUILDER = "{%s}ui-builder" % USER_NS
_ORDINAL_DATATYPES = {"date", "datetime", "time", "integer", "real"}


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _reference(name: Any) -> str:
    return "[" + _text(name) + "]"


def _literal(value: Any) -> str:
    """Quote a Tableau member literal, inverting importer._literal_text."""
    return '"' + _text(value).replace('"', '""') + '"'


def _semantic_type(role: Any, datatype: Any) -> str:
    if _text(role or "dimension").lower() == "measure":
        return "quantitative"
    if _text(datatype).lower() in _ORDINAL_DATATYPES:
        return "ordinal"
    return "nominal"


def _tableau_format(owner: Mapping[str, Any]) -> Optional[str]:
    format_spec = owner.get("format")
    if not isinstance(format_spec, Mapping):
        return None
    value = format_spec.get("tableau")
    return None if value is None else _text(value)


def _new_column(
    internal: str,
    caption: Optional[Any] = None,
    datatype: Optional[Any] = None,
    role: Optional[Any] = None,
    semantic_type: Optional[Any] = None,
    hidden: bool = False,
) -> etree._Element:
    column = etree.Element("column")
    column.set("name", _reference(internal))
    if caption is not None and _text(caption) != internal:
        column.set("caption", _text(caption))
    if datatype is not None:
        column.set("datatype", _text(datatype))
    if role is not None:
        column.set("role", _text(role))
    if semantic_type is not None:
        column.set("type", _text(semantic_type))
    if hidden:
        column.set("hidden", "true")
    return column


def _apply_format(column: etree._Element, owner: Mapping[str, Any]) -> None:
    tableau_format = _tableau_format(owner)
    if tableau_format is not None:
        column.set("default-format", tableau_format)


def _physical_column(name: str, field: Mapping[str, Any]) -> etree._Element:
    datatype = field.get("type")
    role = field.get("role") or "dimension"
    caption = field.get("caption") or name
    column = _new_column(
        name,
        caption=caption,
        datatype=datatype,
        role=role,
        semantic_type=_semantic_type(role, datatype),
        hidden=bool(field.get("hidden")),
    )
    _apply_format(column, field)

    geo = field.get("geo")
    if geo:
        column.set("semantic-role", _text(geo))

    aliases = field.get("aliases") or {}
    if aliases:
        aliases_el = etree.SubElement(column, "aliases")
        for key, value in aliases.items():
            alias = etree.SubElement(aliases_el, "alias")
            alias.set("key", _literal(key))
            alias.set("value", _text(value))
    return column


def _calculation_column(
    ctx: Any,
    ds_id: str,
    calc: Mapping[str, Any],
) -> etree._Element:
    name = calc["name"]
    internal = ctx.calc_internal[(ds_id, name)]
    column = _new_column(
        internal,
        caption=name,
        datatype=calc.get("datatype"),
        role=calc.get("role") or "dimension",
        semantic_type=calc.get("type") or "nominal",
        hidden=bool(calc.get("hidden")),
    )
    _apply_format(column, calc)
    calculation = etree.SubElement(column, "calculation")
    calculation.set("class", "tableau")
    calculation.set(
        "formula",
        ctx.internal_formula(ds_id, calc.get("formula") or ""),
    )
    return column


def _local_field_name(ds: Mapping[str, Any], name: Any) -> str:
    """Translate a ChartLane field caption back to its datasource-local name."""
    text = _text(name)
    fields = ds.get("fields") or {}
    if text in fields:
        return text
    for local, field in fields.items():
        if _text(field.get("caption") or local) == text:
            return _text(local)
    return text


def _group_column(
    ds: Mapping[str, Any],
    group: Mapping[str, Any],
) -> etree._Element:
    name = _text(group.get("name"))
    column = _new_column(
        name,
        caption=name,
        datatype="string",
        role="dimension",
        semantic_type="nominal",
    )
    calculation = etree.SubElement(column, "calculation")
    calculation.set("class", "categorical-bin")
    calculation.set(
        "column",
        _reference(_local_field_name(ds, group.get("field"))),
    )
    calculation.set(
        "include-other",
        "true" if group.get("includeOther") else "false",
    )

    for label, values in (group.get("members") or {}).items():
        bin_el = etree.SubElement(calculation, "bin")
        bin_el.set("value", _literal(label))
        for value in values or []:
            value_el = etree.SubElement(bin_el, "value")
            value_el.text = _literal(value)
    return column


def _number_text(value: Any, default: str) -> str:
    if value is None:
        return default
    if isinstance(value, float):
        return repr(value)
    return _text(value)


def _parameter_reference(ctx: Any, caption: Any) -> str:
    caption_text = _text(caption)
    internal = ctx.param_internal.get(caption_text, caption_text)
    return _reference("Parameters") + "." + _reference(internal)


def _bin_column(
    ctx: Any,
    ds: Mapping[str, Any],
    bin_spec: Mapping[str, Any],
) -> etree._Element:
    name = _text(bin_spec.get("name"))
    local_field = _local_field_name(ds, bin_spec.get("field"))
    source_field = (ds.get("fields") or {}).get(local_field) or {}
    column = _new_column(
        name,
        caption=name,
        datatype=source_field.get("type"),
        role="dimension",
        semantic_type="ordinal",
    )
    calculation = etree.SubElement(column, "calculation")
    calculation.set("class", "bin")
    calculation.set("formula", _reference(local_field))
    calculation.set("peg", _number_text(bin_spec.get("peg"), "0"))

    size_param = bin_spec.get("sizeParam")
    if size_param is not None:
        size = _parameter_reference(ctx, size_param)
    else:
        size = _number_text(bin_spec.get("size"), "1")
    calculation.set("size", size)
    return column


def _set_element(
    ds: Mapping[str, Any],
    set_spec: Mapping[str, Any],
) -> etree._Element:
    name = _text(set_spec.get("name"))
    level = _reference(_local_field_name(ds, set_spec.get("field")))
    exclude = bool(set_spec.get("exclude"))

    group = etree.Element("group", nsmap={"user": USER_NS})
    group.set("name", _reference(name))
    group.set("caption", name)
    group.set(_USER_UI_BUILDER, "filter-group")

    root = etree.SubElement(group, "groupfilter")
    root.set("function", "except" if exclude else "union")
    root.set("level", level)

    if exclude:
        level_members = etree.SubElement(root, "groupfilter")
        level_members.set("function", "level-members")
        level_members.set("level", level)

    for value in set_spec.get("members") or []:
        member = etree.SubElement(root, "groupfilter")
        member.set("function", "member")
        member.set("level", level)
        member.set("member", _literal(value))
    return group


def _computed_set_element(
    ctx: Any,
    ds: Mapping[str, Any],
    set_spec: Mapping[str, Any],
) -> etree._Element:
    """Export the top/bottom-N and condition shapes read by cond_sets.py."""
    name = _text(set_spec.get("name"))
    level = _reference(_local_field_name(ds, set_spec.get("field")))
    group = etree.Element("group", nsmap={"user": USER_NS})
    group.set("name", _reference(name))
    group.set("name-style", "unqualified")
    group.set(_USER_UI_BUILDER, "filter-group")

    top = set_spec.get("top")
    if isinstance(top, Mapping):
        by = top.get("by")
        direction = _text(top.get("direction")).lower()
        if not isinstance(by, Mapping) or direction not in ("top", "bottom"):
            raise ValueError("invalid top/bottom specification for set %s" % name)
        agg = _text(by.get("agg")).upper()
        if not agg or by.get("field") is None:
            raise ValueError("missing aggregation for computed set %s" % name)

        if top.get("nParam") is not None:
            count = _parameter_reference(ctx, top.get("nParam"))
        elif top.get("n") is not None:
            count = _number_text(top.get("n"), "")
        else:
            raise ValueError("missing count for computed set %s" % name)

        root = etree.SubElement(group, "groupfilter")
        root.set("function", "end")
        root.set("count", count)
        root.set("end", direction)
        root.set("units", "records")

        order = etree.SubElement(root, "groupfilter")
        order.set("function", "order")
        order.set("direction", "DESC" if direction == "top" else "ASC")
        by_field = _reference(_local_field_name(ds, by.get("field")))
        order.set("expression", "%s(%s)" % (agg, by_field))

        members = etree.SubElement(order, "groupfilter")
        members.set("function", "level-members")
        members.set("level", level)
        return group

    condition = set_spec.get("condition")
    if condition is not None:
        if not _text(condition).strip():
            raise ValueError("empty condition for computed set %s" % name)
        root = etree.SubElement(group, "groupfilter")
        root.set("function", "filter")
        root.set(
            "expression",
            ctx.internal_formula(ds["id"], _text(condition)),
        )
        members = etree.SubElement(root, "groupfilter")
        members.set("function", "level-members")
        members.set("level", level)
        return group

    raise ValueError("unsupported computed set %s" % name)


def column_elements(ctx: Any, ds: Mapping[str, Any]) -> List[etree._Element]:
    """Return all field-related children of a datasource element."""
    elements: List[etree._Element] = []
    ds_id = ds["id"]

    for name, field in (ds.get("fields") or {}).items():
        elements.append(_physical_column(_text(name), field))

    for calc in ctx.workbook.get("calcs") or []:
        if calc.get("datasource") == ds_id:
            elements.append(_calculation_column(ctx, ds_id, calc))

    for group in ds.get("groups") or []:
        elements.append(_group_column(ds, group))
    for bin_spec in ds.get("bins") or []:
        elements.append(_bin_column(ctx, ds, bin_spec))
    for set_spec in ds.get("sets") or []:
        if "top" in set_spec or "condition" in set_spec:
            elements.append(_computed_set_element(ctx, ds, set_spec))
        else:
            elements.append(_set_element(ds, set_spec))
    return elements


def hierarchy_elements(ds: Mapping[str, Any]) -> Optional[etree._Element]:
    hierarchies = ds.get("hierarchies") or []
    if not hierarchies:
        return None

    root = etree.Element("drill-paths")
    for hierarchy in hierarchies:
        path = etree.SubElement(root, "drill-path")
        path.set("name", _text(hierarchy.get("name")))
        for level in hierarchy.get("levels") or []:
            field = etree.SubElement(path, "field")
            field.text = _reference(_local_field_name(ds, level))
    return root


def folder_elements(ds: Mapping[str, Any]) -> None:
    """ChartLane has no display-folder model, so no folder XML is emitted."""
    return None
