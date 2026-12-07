# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import workbook-level Tableau parameters."""

from typing import Any, Dict, List, Optional, Tuple

from lxml import etree


def _literal(raw: Optional[str], datatype: str) -> Any:
    """Convert a Tableau literal to its ChartLane value."""
    if raw is None:
        return None
    text = raw.strip()

    if datatype == "string":
        if len(text) >= 2 and text.startswith('"') and text.endswith('"'):
            return text[1:-1].replace('""', '"')
        return text
    if datatype in ("date", "datetime"):
        if len(text) >= 2 and text.startswith("#") and text.endswith("#"):
            text = text[1:-1]
        return text.split(" ", 1)[0].split("T", 1)[0]
    if datatype == "boolean":
        lowered = text.lower()
        if lowered in ("true", "false"):
            return lowered == "true"
        return text
    if datatype == "integer":
        return int(text)
    if datatype == "real":
        return float(text)
    return text


def _range_value(el: Optional[etree._Element], attr: str, datatype: str) -> Any:
    if el is None:
        return None
    return _literal(el.get(attr), datatype)


def _allowed(column: etree._Element, domain: str, datatype: str) -> Dict[str, Any]:
    if domain == "list":
        members = []
        for member in column.findall("./members/member"):
            value = _literal(member.get("value"), datatype)
            alias = member.get("alias")
            if alias is None:
                alias = value
            members.append({"value": value, "alias": alias})
        return {"kind": "list", "list": members}

    if domain == "range":
        range_el = column.find("./range")
        return {
            "kind": "range",
            "min": _range_value(range_el, "min", datatype),
            "max": _range_value(range_el, "max", datatype),
            "step": _range_value(range_el, "granularity", datatype),
        }

    return {"kind": "all"}


def parse_parameters(
    root: etree._Element, report: Any
) -> Tuple[List[Dict[str, Any]], Dict[str, str]]:
    """Read the Parameters datasource and return parameters and name mappings."""
    if root.tag == "datasource" and root.get("name") == "Parameters":
        datasource = root
    else:
        datasource = root.find("./datasources/datasource[@name='Parameters']")
    if datasource is None:
        return [], {}

    parameters: List[Dict[str, Any]] = []
    names: Dict[str, str] = {}

    for column in datasource.findall("./column"):
        internal = column.get("name") or ""
        if internal.startswith("[") and internal.endswith("]"):
            internal = internal[1:-1]
        caption = column.get("caption") or internal
        datatype = column.get("datatype") or "string"
        domain = column.get("param-domain-type") or "any"

        raw_value = column.get("value")
        if raw_value is None:
            calculation = column.find("./calculation")
            if calculation is not None:
                raw_value = calculation.get("formula")

        parameters.append({
            "name": caption,
            "internalName": internal,
            "type": "date" if datatype == "datetime" else datatype,
            "value": _literal(raw_value, datatype),
            "allowed": _allowed(column, domain, datatype),
        })
        names[internal] = caption

        if datatype == "datetime":
            report.add(
                "parameter",
                caption,
                "amber",
                code="datetime_parameter",
                message="Datetime parameter imported as a date; the time part is dropped.",
            )
        else:
            report.add("parameter", caption, "green")

    return parameters, names
