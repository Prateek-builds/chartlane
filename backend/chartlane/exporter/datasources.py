# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export Tableau datasource and workbook-parameter elements."""

from typing import Any, Mapping, Optional

from lxml import etree

from .ds_connection import connection_element, extract_element, published_elements
from .ds_fields import column_elements, hierarchy_elements

try:
    from .filters import filter_element
except ImportError:
    filter_element = None


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _literal(value: Any, datatype: str) -> Optional[str]:
    """Serialize a ChartLane value using Tableau's literal syntax."""
    if value is None:
        return None
    kind = (datatype or "string").lower()
    if kind == "string":
        return '"' + _text(value).replace('"', '""') + '"'
    if kind in ("date", "datetime"):
        text = _text(value)
        if len(text) >= 2 and text.startswith("#") and text.endswith("#"):
            text = text[1:-1]
        return "#" + text + "#"
    if kind == "boolean":
        if isinstance(value, str):
            return "true" if value.strip().lower() == "true" else "false"
        return "true" if bool(value) else "false"
    if isinstance(value, float):
        return repr(value)
    return _text(value)


def parameters_datasource(ctx: Any) -> Optional[etree._Element]:
    """Build the synthetic Parameters datasource, if the workbook has any."""
    parameters = ctx.workbook.get("parameters") or []
    if not parameters:
        return None

    root = etree.Element(
        "datasource", {"name": "Parameters", "hasconnection": "false"}
    )
    for index, parameter in enumerate(parameters, 1):
        caption = _text(parameter.get("name"))
        datatype = _text(
            parameter.get("type") or parameter.get("datatype") or "string"
        )
        internal = ctx.param_internal.get(caption, "Parameter %d" % index)
        allowed = parameter.get("allowed") or {}
        domain = allowed.get("kind") or "any"
        if domain == "all":
            domain = "any"
        value = _literal(parameter.get("value"), datatype)

        attributes = {
            "caption": caption,
            "name": "[" + internal + "]",
            "datatype": datatype,
            "param-domain-type": domain,
            "role": "dimension",
            "type": "nominal",
        }
        if value is not None:
            attributes["value"] = value
        column = etree.SubElement(root, "column", attributes)
        calculation = etree.SubElement(
            column, "calculation", {"class": "tableau"}
        )
        if value is not None:
            calculation.set("formula", value)

        if domain == "range":
            range_element = etree.SubElement(column, "range")
            for key, attribute in (
                ("min", "min"),
                ("max", "max"),
                ("step", "granularity"),
            ):
                literal = _literal(allowed.get(key), datatype)
                if literal is not None:
                    range_element.set(attribute, literal)
        elif domain == "list":
            members = etree.SubElement(column, "members")
            for member in allowed.get("list") or []:
                member_value = member.get("value")
                member_attributes = {}
                literal = _literal(member_value, datatype)
                if literal is not None:
                    member_attributes["value"] = literal
                alias = member.get("alias")
                # An absent alias is imported as the value itself.  Omitting
                # that default also preserves numeric and boolean alias types.
                if alias is not None and (
                    isinstance(alias, str) or alias != member_value
                ):
                    member_attributes["alias"] = _text(alias)
                etree.SubElement(members, "member", member_attributes)
    return root


def datasource_element(ctx: Any, ds: Mapping[str, Any]) -> etree._Element:
    """Assemble one ordinary datasource and all of its field metadata."""
    caption = ds.get("name") or ds.get("caption") or ds.get("id") or "Datasource"
    root = etree.Element(
        "datasource",
        {
            "caption": _text(caption),
            "name": ctx.ds_internal[ds["id"]],
            "inline": "true",
            "version": "18.1",
        },
    )

    children = published_elements(ctx, ds)
    if not children:
        children = [connection_element(ctx, ds)]
    for child in children:
        root.append(child)

    etree.SubElement(root, "aliases", {"enabled": "yes"})
    date_attributes = {}
    if ds.get("startOfWeek") is not None:
        date_attributes["start-of-week"] = _text(ds.get("startOfWeek"))
    if ds.get("fiscalYearStart") is not None:
        date_attributes["fiscal-year-start"] = _text(ds.get("fiscalYearStart"))
    if date_attributes:
        etree.SubElement(root, "date-options", date_attributes)

    extract = extract_element(ctx, ds)
    if extract is not None:
        root.append(extract)
    for column in column_elements(ctx, ds):
        root.append(column)

    if filter_element is not None:
        for datasource_filter in ds.get("filters") or []:
            exported = filter_element(ctx, ds["id"], datasource_filter)
            if exported is not None:
                root.append(exported)

    hierarchies = hierarchy_elements(ds)
    if hierarchies is not None:
        root.append(hierarchies)
    return root
