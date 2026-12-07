# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Context construction and whole-package conversion for ChartLane's Tableau importer."""

import os
import re
import tempfile
from typing import Any, Dict, List, Optional, Set

from lxml import etree

from . import connections, dashboard, fields, hyper, package, parameters, worksheet
from .cycles import find_cycles
from .dsextras import parse_datasource_extras
from .model_graph import parse_object_graph
from .model_joins import parse_relation_model
from .real_sorts import default_sorts_note
from .rebind import apply_rebind
from .spatial import spatial_functions
from .report import Report


_CALC_CLASSES = {"tableau", "categorical-bin", "bin"}
_USER_BUILDER = "{http://www.tableausoftware.com/xml/user}ui-builder"
_USER_NAMESPACE = "http://www.tableausoftware.com/xml/user"
_PASSTHROUGH_AGGREGATIONS = {
    "stdev",
    "stdevp",
    "stddev",
    "stddevp",
    "var",
    "varp",
    "variance",
    "variancep",
    "covar",
    "covarp",
    "corr",
}
_INSTANCE_DERIVATION_RE = re.compile(r"\[([A-Za-z][A-Za-z0-9]*):[^\]]*\]")


def slug(text: str) -> str:
    """Lowercase text and replace runs of non-alphanumerics with underscores."""
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def _local_name(name: Optional[str]) -> str:
    if not name:
        return ""
    if len(name) >= 2 and name.startswith("[") and name.endswith("]"):
        return name[1:-1].replace("]]", "]")
    return name


def build_context(root: etree._Element, name: Optional[str] = None) -> Dict[str, Any]:
    """Build the datasource, field, parameter, window, and dashboard lookup context."""
    is_tds = root.tag == "datasource"
    sources = [root] if is_tds else root.findall("./datasources/datasource")

    ds_ids: Dict[str, str] = {}
    ds_captions: Dict[str, str] = {}
    field_names: Dict[str, Dict[str, str]] = {}
    params: Dict[str, str] = {}
    used_ids: Set[str] = set()

    for ds in sources:
        internal = (ds.get("formatted-name") if is_tds else ds.get("name")) or ""

        if not is_tds and internal == "Parameters":
            for column in ds.findall("./column"):
                local = _local_name(column.get("name"))
                if local:
                    params[local] = column.get("caption") or local
            continue

        if is_tds:
            caption = ds.get("caption") or name or internal
        else:
            caption = ds.get("caption") or internal

        base_id = "ds_" + slug(caption)
        ds_id = base_id
        suffix = 2
        while ds_id in used_ids:
            ds_id = "%s_%d" % (base_id, suffix)
            suffix += 1
        used_ids.add(ds_id)

        ds_ids[internal] = ds_id
        ds_captions[internal] = caption
        fields: Dict[str, str] = {}

        for column in ds.findall("./column"):
            local = _local_name(column.get("name"))
            if not local:
                continue
            calculation = column.find("./calculation")
            if calculation is not None and calculation.get("class") in _CALC_CLASSES:
                fields[local] = column.get("caption") or local
            else:
                fields[local] = local

        for group in ds.findall("./group"):
            builder = group.get(_USER_BUILDER) or group.get("user:ui-builder")
            if builder != "filter-group":
                continue
            local = _local_name(group.get("name"))
            if local:
                fields[local] = group.get("caption") or local

        field_names[internal] = fields

    windows: Dict[str, Dict[str, List[Dict[str, Optional[str]]]]] = {}
    for window in root.findall("./windows/window"):
        if window.get("class") != "worksheet":
            continue
        cards = [
            {"type": card.get("type"), "param": card.get("param")}
            for card in window.iter("card")
        ]
        windows[window.get("name", "")] = {"cards": cards}

    sheet_names = [
        worksheet.get("name", "")
        for worksheet in root.findall("./worksheets/worksheet")
    ]

    dashboards: Dict[str, List[str]] = {}
    for dashboard in root.findall("./dashboards/dashboard"):
        sheets: List[str] = []
        seen: Set[str] = set()
        zones = dashboard.find("./zones")
        if zones is not None:
            for zone in zones.iter("zone"):
                sheet = zone.get("name")
                if sheet and zone.get("type-v2") is None and sheet not in seen:
                    seen.add(sheet)
                    sheets.append(sheet)
        dashboards[dashboard.get("name", "")] = sheets

    return {
        "ds_ids": ds_ids,
        "ds_captions": ds_captions,
        "field_names": field_names,
        "params": params,
        "windows": windows,
        "sheet_names": sheet_names,
        "dashboards": dashboards,
    }


def _inventory(root: etree._Element) -> Dict[str, int]:
    """Count source elements independently of the importer's parse routines."""
    nonparam = [
        datasource
        for datasource in root.xpath("./datasources/datasource | self::datasource")
        if datasource.get("name") != "Parameters"
    ]
    inventory = {
        "datasource": len(nonparam),
        "parameter": len(root.xpath("//datasource[@name='Parameters']/column")),
        "calc": sum(
            len(datasource.xpath("./column[calculation/@class='tableau']"))
            for datasource in nonparam
        ),
        "group": sum(
            len(datasource.xpath("./column[calculation/@class='categorical-bin']"))
            for datasource in nonparam
        ),
        "bin": sum(
            len(datasource.xpath("./column[calculation/@class='bin']"))
            for datasource in nonparam
        ),
        "set": sum(
            len(
                datasource.xpath(
                    "./group[@user:ui-builder='filter-group']",
                    namespaces={"user": _USER_NAMESPACE},
                )
            )
            for datasource in nonparam
        ),
        "hierarchy": sum(
            len(datasource.xpath("./drill-paths/drill-path"))
            for datasource in nonparam
        ),
        "folder": sum(
            len(datasource.xpath("./folders-common/folder"))
            for datasource in nonparam
        ),
        "worksheet": len(root.xpath("//worksheets/worksheet")),
        "filter": len(root.xpath("//worksheet/table/view/filter"))
        + len(root.xpath("./datasources/datasource/filter")),
        "refline": len(
            root.xpath(
                "//worksheet/table/*[self::reference-line or self::reference-band "
                "or self::reference-distribution]"
            )
        ),
        "dashboard": len(root.xpath("//dashboards/dashboard")),
        "device": len(root.xpath("//devicelayouts/devicelayout")),
        "zone": len(root.xpath("//dashboard//zone")),
        "action": len(root.xpath("//actions/action")),
    }
    return {kind: count for kind, count in inventory.items() if count}


def _package_file(files: Dict[str, bytes], name: str) -> Optional[str]:
    """Find the package key for a Hyper path, tolerating XML path separators."""
    if not name:
        return None
    if name in files:
        return name
    normalized = name.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    normalized = normalized.lstrip("/")
    for path in files:
        if path.replace("\\", "/") == normalized:
            return path
    return None


def _report_stories(root: etree._Element, report: Report, filename: str) -> None:
    """Report each logical story once, whether stored as a story or a window."""
    story_elements = list(root.xpath("//stories/story"))
    story_elements.extend(root.xpath("//windows/window[@class='story']"))
    seen: Set[str] = set()
    for index, story in enumerate(story_elements, 1):
        name = story.get("name") or story.get("caption") or "Story %d" % index
        if name in seen:
            continue
        seen.add(name)
        report.add(
            "workbook",
            filename,
            "red",
            code="story_not_supported",
            message="Story %r is not supported and was not imported." % name,
        )


def _report_passthrough_aggregations(
    worksheet_el: etree._Element, report: Report
) -> None:
    """Keep dependency-only aggregation passthroughs visible in the report."""
    name = worksheet_el.get("name") or ""
    if any(
        entry["kind"] == "worksheet"
        and entry["name"] == name
        and entry.get("code") == "agg_passthrough"
        for entry in report.entries
    ):
        return

    found: Dict[str, str] = {}

    def note(value: Optional[str]) -> None:
        candidate = (value or "").strip()
        key = candidate.lower()
        if key in _PASSTHROUGH_AGGREGATIONS:
            found.setdefault(key, candidate)

    for element in worksheet_el.iter():
        note(element.get("derivation"))
        values = list(element.attrib.values())
        if element.text:
            values.append(element.text)
        for value in values:
            for match in _INSTANCE_DERIVATION_RE.finditer(value or ""):
                note(match.group(1))

    if not found:
        return
    derivations = sorted(found.values(), key=str.lower)
    report.add(
        "worksheet",
        name,
        "amber",
        code="agg_passthrough",
        message=(
            "Aggregation derivations are passed through to the engine: "
            + ", ".join(derivations)
        ),
    )


def parse_xml(xml: bytes) -> etree._Element:
    """Parse an untrusted Tableau XML document: no entities, no DTD, no network; then normalise feature-prefixed names."""
    from .normalize import normalize_fcp
    try:
        root = etree.fromstring(xml, etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False,
                                                     dtd_validation=False, huge_tree=False))
    except (etree.XMLSyntaxError, ValueError) as exc:
        raise package.PackageError("Could not parse the XML: {}".format(exc)) from exc
    return normalize_fcp(root)


def import_bytes(data: bytes, filename: str, out_dir: Optional[str] = None, rebind: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Import a Tableau package into a ChartLane workbook, report, and asset mapping."""
    return _import_package(package.load_package(data, filename), filename, out_dir, rebind)


def import_path(path: str, out_dir: Optional[str] = None, filename: Optional[str] = None,
                spill_threshold: int = 64 * 1024 * 1024, rebind: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Like import_bytes for a file on disk: big members (Hyper extracts) are streamed to disk, never held in memory."""
    name = filename or os.path.basename(path)
    spill_dir = os.path.join(out_dir, "_spill") if out_dir else None
    pkg = package.load_package_path(path, filename=name, spill_dir=spill_dir, spill_threshold=spill_threshold)
    result = _import_package(pkg, name, out_dir, rebind)
    used = set(result["assets"].values())
    for spilled in pkg.spilled.values():        # extracts already converted to Parquet are not kept
        if spilled not in used and os.path.exists(spilled):
            os.remove(spilled)
    return result


def _import_package(pkg: "package.Package", filename: str, out_dir: Optional[str], rebind: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    try:
        root = parse_xml(pkg.xml)
    except (etree.XMLSyntaxError, ValueError) as exc:
        raise package.PackageError(
            "Could not parse the XML in {!r}: {}".format(filename, exc)
        ) from exc

    base_filename = os.path.basename(filename)
    report = Report(filename, pkg.kind)
    ctx = build_context(root, pkg.name)
    parameter_list, parameter_names = parameters.parse_parameters(root, report)
    ctx.setdefault("params", {}).update(parameter_names)

    is_tds = root.tag == "datasource"
    source_elements = [root] if is_tds else root.findall("./datasources/datasource")
    datasources: List[Dict[str, Any]] = []
    calcs: List[Dict[str, Any]] = []

    for datasource_el in source_elements:
        if datasource_el.get("name") == "Parameters":
            continue
        internal = (
            datasource_el.get("formatted-name") if is_tds else datasource_el.get("name")
        ) or ""
        caption = (
            ctx.get("ds_captions", {}).get(internal)
            or datasource_el.get("caption")
            or internal
        )
        ds_id = ctx.get("ds_ids", {}).get(internal) or "ds_" + slug(caption)

        connection_info = connections.parse_connection(
            datasource_el, report, caption, ctx.get("params", {})
        )
        field_info = fields.parse_fields(datasource_el, report, ds_id, ctx)
        default_sorts_note(datasource_el, report, caption)
        for calc in field_info["calcs"]:
            used = spatial_functions(calc.get("formula") or "")
            if used:
                report.add("calc", "%s/%s" % (caption, calc["name"]), "red", "spatial_function_not_supported",
                           "spatial functions are not supported in phase one: " + ", ".join(used))
        for cycle in find_cycles(field_info["calcs"]):
            for calc_name in cycle:
                report.add("calc", "%s/%s" % (caption, calc_name), "red", "calc_cycle",
                           "calculated fields refer to each other in a loop: " + " -> ".join(cycle + [cycle[0]]))
        datasource_info: Dict[str, Any] = {
            "id": ds_id,
            "name": caption,
            "internalName": internal,
        }
        datasource_info.update(connection_info)
        model = parse_object_graph(datasource_el, report, caption) or parse_relation_model(datasource_el)
        if model:
            datasource_info["model"] = model          # Sheet Spec v0.4: tables, joins, unions, relationships
        datasource_info["fields"] = field_info["fields"]
        datasource_info["hierarchies"] = field_info["hierarchies"]
        for key in ("groups", "bins", "sets"):
            datasource_info[key] = field_info[key]
        datasource_info.update(parse_datasource_extras(datasource_el, ctx, report, caption))
        datasources.append(datasource_info)
        calcs.extend(field_info["calcs"])
        report.ensure("datasource", caption)

    sheets: Dict[str, Dict[str, Any]] = {}
    for worksheet_el in root.findall("./worksheets/worksheet"):
        sheet = worksheet.parse_worksheet(worksheet_el, ctx, report)
        _report_passthrough_aggregations(worksheet_el, report)
        sheets[worksheet_el.get("name") or ""] = sheet

    dashboards: Dict[str, Dict[str, Any]] = {}
    for dashboard_el in root.findall("./dashboards/dashboard"):
        converted = dashboard.parse_dashboard(dashboard_el, ctx, report)
        converted["actions"] = []
        dashboards[dashboard_el.get("name") or ""] = converted

    action_elements = root.findall("./actions/action")
    converted_actions = dashboard.parse_actions(root, ctx, report)
    dashboard_names = list(dashboards)
    for index, action in enumerate(converted_actions):
        destination: Optional[str] = None
        if index < len(action_elements):
            for source in action_elements[index].findall("./source"):
                named_dashboard = source.get("dashboard")
                if named_dashboard in dashboards:
                    destination = named_dashboard
                    break
        if destination is None and dashboard_names:
            destination = dashboard_names[0]
        if destination is not None:
            dashboards[destination]["actions"].append(action)

    workbook = {
        "chartlane": "0.1",
        "name": pkg.name,
        "import": {
            "source": filename,
            "kind": pkg.kind,
            "sourceBuild": root.get("source-build"),
            "version": root.get("version"),
        },
        "parameters": parameter_list,
        "datasources": datasources,
        "calcs": calcs,
        "sheets": sheets,
        "dashboards": dashboards,
        "order": list(sheets) + list(dashboards),
    }

    relationships = root.xpath(
        "//object-graph//relationship | //relationships//relationship"
    )
    if relationships:
        count = len(relationships)
        report.add(
            "workbook", base_filename, "green", code="relationships_imported",
            message="{} relationship{} imported as logical-table relationships (Sheet Spec v0.4)".format(
                count, "" if count == 1 else "s"),
        )

    _report_stories(root, report, base_filename)

    output_dir = (
        os.path.abspath(os.fspath(out_dir)) if out_dir is not None else None
    )

    def require_output_dir() -> str:
        nonlocal output_dir
        if output_dir is None:
            output_dir = tempfile.mkdtemp(prefix="chartlane-import-")
        os.makedirs(output_dir, exist_ok=True)
        return output_dir

    rebound = set(apply_rebind(workbook, report.entries, rebind)) if rebind else set()
    extract_package_paths: Set[str] = set()
    for datasource_info in datasources:
        extract_info = datasource_info.get("extract")
        if not extract_info or datasource_info.get("name") in rebound:
            continue
        caption = datasource_info["name"]
        hyper_name = extract_info.get("hyper") or ""
        package_path = _package_file(dict(pkg.files, **pkg.spilled), hyper_name)
        if hyper_name.lower().endswith(".tde"):
            if package_path is not None:
                extract_package_paths.add(package_path)  # old format: reported by connections.py (tde_not_supported)
            continue
        if package_path is None:
            if hyper_name:
                message = (
                    "Hyper extract file %r is not present in the package; "
                    "the extract reference is kept." % hyper_name
                )
            else:
                message = "The extract datasource does not name a Hyper file in the package."
            report.add(
                "extract",
                caption,
                "amber",
                code="extract_file_missing",
                message=message,
            )
            continue

        extract_package_paths.add(package_path)
        try:
            if package_path in pkg.spilled:
                converted = hyper.extract_path_to_parquet(
                    pkg.spilled[package_path], require_output_dir(), datasource_info["id"])
            else:
                converted = hyper.extract_to_parquet(
                    pkg.files[package_path],
                    require_output_dir(),
                    datasource_info["id"],
                )
        except hyper.HyperUnavailable as exc:
            report.add(
                "extract",
                caption,
                "amber",
                code="hyper_unavailable",
                message=str(exc) or exc.__class__.__name__,
            )
        except ValueError as exc:
            report.add("extract", caption, "amber", code="extract_unreadable", message=str(exc))
        else:
            extract_info["parquet"] = converted.get("parquet")
            extract_info["tables"] = converted.get("tables") or []
            report.add(
                "extract",
                caption,
                "amber",
                code="hyper_to_parquet",
                message=(
                    "converted to Parquet; consider switching to a live connection "
                    "where the warehouse table exists"
                ),
            )

    assets: Dict[str, str] = {}
    asset_items = [
        (path, contents)
        for path, contents in pkg.files.items()
        if path not in extract_package_paths
    ]
    if asset_items:
        asset_root = os.path.join(require_output_dir(), "assets")
        for package_path, contents in asset_items:
            destination = os.path.join(asset_root, *package_path.split("/"))
            os.makedirs(os.path.dirname(destination), exist_ok=True)
            with open(destination, "wb") as stream:
                stream.write(contents)
            assets[package_path] = destination

    for package_path, spilled_path in pkg.spilled.items():
        if package_path not in extract_package_paths:
            assets[package_path] = spilled_path
    report.inventory = _inventory(root)
    return {
        "workbook": workbook,
        "report": report.to_dict(),
        "assets": assets,
    }
