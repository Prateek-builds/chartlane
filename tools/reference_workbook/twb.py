# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build the synthetic Tableau workbook used by the reference-workbook tools."""
import xml.etree.ElementTree as ET

CONSTANTS = {
    "workbook_version": "18.1", "datasource_version": "18.1",
    "source_build": "18.1.0", "source_platform": "any",
    "base_derivation": "none", "calc_derivation": "usr",
    "discrete_code": "nk", "continuous_code": "qk",
    "real_format": "n#,##0.000000000000", "connection_class": "textscan",
    "ordering": {
        "table_down": "Rows", "table_across": "Columns",
        "table_across_then_down": "Table", "cell": "CellInPane", "fields": "Field",
    },
    "fields": (
        ("ID", "integer", "dimension", "ordinal"), ("K", "string", "dimension", "nominal"),
        ("Grp", "string", "dimension", "nominal"), ("Cat", "string", "dimension", "nominal"),
        ("S", "string", "dimension", "nominal"), ("N", "integer", "measure", "quantitative"),
        ("X", "real", "measure", "quantitative"), ("D", "date", "dimension", "ordinal"),
        ("TS", "datetime", "dimension", "ordinal"), ("B", "boolean", "dimension", "nominal"),
    ),
}


def _base_ref(field):
    return "[ref_facts].[%s:%s:%s]" % (
        CONSTANTS["base_derivation"], field, CONSTANTS["discrete_code"])


def _calc_ref(number, numeric):
    code = CONSTANTS["continuous_code"] if numeric else CONSTANTS["discrete_code"]
    return "[ref_facts].[%s:Calculation_%d:%s]" % (CONSTANTS["calc_derivation"], number, code)


def _value(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        return ""
    return str(value)


def _add_calc(datasource, caption, name, formula, ftype):
    numeric = ftype in ("integer", "real")
    attrs = {
        "caption": caption, "datatype": ftype, "name": name,
        "role": "measure" if numeric else "dimension",
        "type": "quantitative" if numeric else "nominal",
    }
    if ftype == "real":
        attrs["default-format"] = CONSTANTS["real_format"]
    column = ET.SubElement(datasource, "column", attrs)
    ET.SubElement(column, "calculation", {"class": "tableau", "formula": formula})
    return numeric


def _instance(parent, ref, numeric=False, user=False):
    return ET.SubElement(parent, "column-instance", {
        "column": ref, "derivation": "User" if user else "None",
        "name": ref.split(".", 1)[1], "type": "quantitative" if numeric else "nominal",
    })


def build_twb(items, csv_rel_path, workbook_name="ChartLane reference"):
    """Return workbook XML; calculation and parameter numbers are workbook-global."""
    root = ET.Element("workbook", {
        "name": workbook_name, "version": CONSTANTS["workbook_version"],
        "source-build": CONSTANTS["source_build"], "source-platform": CONSTANTS["source_platform"],
    })
    datasources = ET.SubElement(root, "datasources")
    datasource = ET.SubElement(datasources, "datasource", {
        "caption": "ref_facts", "inline": "true", "name": "ref_facts",
        "version": CONSTANTS["datasource_version"],
    })
    ET.SubElement(datasource, "connection", {
        "class": CONSTANTS["connection_class"], "filename": str(csv_rel_path)})
    for name, dtype, role, kind in CONSTANTS["fields"]:
        ET.SubElement(datasource, "column", {
            "datatype": dtype, "name": "[%s]" % name, "role": role, "type": kind})
    parameters = ET.SubElement(datasources, "datasource", {
        "hasconnection": "false", "name": "Parameters"})
    worksheets = ET.SubElement(root, "worksheets")
    parameter_number = 1

    for number, item in enumerate(items, 1):
        ftype = item.get("ftype") or "real"
        for name, formula in item.get("helpers", {}).items():
            _add_calc(datasource, name, "[%s]" % name, formula, "real")
        numeric = _add_calc(datasource, item["case"], "[Calculation_%d]" % number,
                            item["formula"], ftype)
        for name, (ptype, value) in item.get("params", {}).items():
            ET.SubElement(parameters, "column", {
                "caption": name, "datatype": ptype, "name": "[Parameter %d]" % parameter_number,
                "param-domain-type": "any", "role": "measure", "type": "quantitative",
                "value": _value(value),
            })
            parameter_number += 1

        worksheet = ET.SubElement(worksheets, "worksheet", {"name": item["sheet"]})
        table_node = ET.SubElement(worksheet, "table")
        view = ET.SubElement(table_node, "view")
        view_sources = ET.SubElement(view, "datasources")
        ET.SubElement(view_sources, "datasource", {"name": "ref_facts"})
        if item.get("params"):
            ET.SubElement(view_sources, "datasource", {"name": "Parameters"})
        ET.SubElement(view, "aggregation", {"value": "true"})
        instances = ET.SubElement(view, "column-instances")
        dims, cols = list(item.get("dims", ())), list(item.get("cols", ()))
        filters, compute = item.get("filters", []), item.get("compute")
        used = dims + cols
        for spec in filters:
            if spec.get("kind") == "categorical":
                used.append(spec["field"]["field"])
        if compute and compute.get("computeUsing") == "fields":
            used.extend(compute.get("fields", []))
        for field in dict.fromkeys(used):
            _instance(instances, _base_ref(field))
        calc_ref = _calc_ref(number, numeric)
        calc_instance = _instance(instances, calc_ref, numeric, True)
        if compute:
            kind = compute["computeUsing"]
            attrs = {"ordering-type": CONSTANTS["ordering"][kind]}
            if kind == "fields" and compute.get("fields"):
                attrs["ordering-field"] = " / ".join(
                    _base_ref(field) for field in compute["fields"])
            ET.SubElement(calc_instance, "table-calc", attrs)

        ET.SubElement(table_node, "rows").text = " / ".join(_base_ref(f) for f in dims)
        ET.SubElement(table_node, "cols").text = " / ".join(_base_ref(f) for f in cols)
        for spec in filters:
            if spec.get("kind") != "categorical":
                continue
            ref = _base_ref(spec["field"]["field"])
            attrs = {"class": "categorical", "column": ref}
            if spec.get("context"):
                attrs["context"] = "true"
            filter_node = ET.SubElement(table_node, "filter", attrs)
            for value in spec.get("values", []):
                ET.SubElement(filter_node, "groupfilter", {
                    "function": "member", "level": ref, "member": _value(value)})
        ET.SubElement(table_node, "mark", {"class": "text"})
        encodings = ET.SubElement(table_node, "encodings")
        ET.SubElement(encodings, "text", {"column": calc_ref})

    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="unicode")
