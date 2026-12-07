# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import Tableau dashboards, device layouts, and actions (FORMAT.md sections 7 and 10)."""

from typing import Any, Dict, List, Optional, Tuple

from .shelves import decode_instance, parse_shelf


def _int(value: Any, default: int = 0) -> int:
    if value is None:
        return default
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def _true(value: Any) -> bool:
    return str(value).lower() in ("true", "1", "yes")


def _size(el: Any, device: bool = False) -> Dict[str, Any]:
    size_el = el.find("size")
    mode = size_el.get("sizing-mode", "automatic") if size_el is not None else "automatic"
    if mode == "fixed":
        width = size_el.get("minwidth") or size_el.get("maxwidth")
        height = size_el.get("minheight") or size_el.get("maxheight")
        return {"mode": "fixed", "w": _int(width), "h": _int(height)}
    if mode == "range":
        return {
            "mode": "range",
            "minW": _int(size_el.get("minwidth")),
            "minH": _int(size_el.get("minheight")),
            "maxW": _int(size_el.get("maxwidth")),
            "maxH": _int(size_el.get("maxheight")),
        }
    if device:
        height = None
        if size_el is not None:
            height = size_el.get("minheight") or size_el.get("maxheight")
        return {"mode": "automatic", "h": _int(height)}
    return {"mode": "automatic"}


def _geometry(zone: Any, size: Dict[str, Any]) -> Dict[str, int]:
    x, y = _int(zone.get("x")), _int(zone.get("y"))
    w, h = _int(zone.get("w")), _int(zone.get("h"))
    if size.get("mode") == "fixed":
        width, height = _int(size.get("w")), _int(size.get("h"))
        return {
            "x": int(round(x * width / 100000)),
            "y": int(round(y * height / 100000)),
            "w": int(round(w * width / 100000)),
            "h": int(round(h * height / 100000)),
        }
    return {"x": x, "y": y, "w": w, "h": h}


def _first_ref(expr: Optional[str]) -> Tuple[str, str]:
    refs = parse_shelf(expr or "")
    if not refs:
        return "", ""
    return refs[0].get("ds") or "", refs[0].get("instance") or ""


def _field_name(expr: Optional[str], ctx: Dict[str, Any]) -> str:
    if not expr:
        return ""
    ds, instance = _first_ref(expr)
    if not instance:
        return expr
    decoded = decode_instance(instance)
    column = decoded["column"] if decoded is not None else instance
    names = ctx.get("field_names", {}).get(ds, {})
    return names.get(column, column)


def _parameter_name(expr: Optional[str], ctx: Dict[str, Any]) -> str:
    if not expr:
        return ""
    _ds, instance = _first_ref(expr)
    if not instance:
        return expr
    params = ctx.get("params", {})
    if instance in params:
        return params[instance]
    return params.get("[%s]" % instance, instance)


def _raw_ref_name(expr: Optional[str]) -> str:
    """Return a reference's column name without its datasource qualifier."""
    if not expr:
        return ""
    _ds, instance = _first_ref(expr)
    if not instance:
        return expr
    decoded = decode_instance(instance)
    return decoded["column"] if decoded is not None else instance


def _run_styles(zone: Any) -> List[Dict[str, Any]]:
    """Rich text of a text zone: one entry per <run> with text and its formatting (fontsize, bold, italic, underline, fontcolor, fontname)."""
    runs: List[Dict[str, Any]] = []
    for run in zone.findall(".//run"):
        entry: Dict[str, Any] = {"text": "".join(run.itertext())}
        size = run.get("fontsize")
        if size:
            try:
                entry["fontSize"] = float(size) if "." in size else int(size)
            except ValueError:
                pass
        for source, target in (("bold", "bold"), ("italic", "italic"), ("underline", "underline")):
            if run.get(source) is not None:
                entry[target] = _true(run.get(source))
        if run.get("fontcolor"):
            entry["color"] = run.get("fontcolor")
        if run.get("fontname"):
            entry["fontName"] = run.get("fontname")
        if run.get("fontalignment") in ("left", "center", "right"):
            entry["align"] = run.get("fontalignment")
        runs.append(entry)
    return runs


def _text_runs(zone: Any) -> str:
    return "".join("".join(run.itertext()) for run in zone.findall(".//run"))


def _is_nested_dashboard(zone: Any, name: str, ctx: Dict[str, Any]) -> bool:
    """Untyped dashboard zones may reference another dashboard instead of a sheet."""
    return bool(
        name
        and not zone.get("type-v2")
        and name in ctx.get("dashboards", {})
        and name not in ctx.get("sheet_names", [])
    )


def _number(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _walk_zone(
    zone: Any,
    parent_type: Optional[str],
    prefix: str,
    size: Dict[str, Any],
    ctx: Dict[str, Any],
    report: Any,
    out: List[Dict[str, Any]],
    parent_has_flow: bool = False,
    parent_free_form: bool = False,
) -> None:
    zone_id = zone.get("id") or ""
    # Newer workbooks use type-v2; older workbooks use type for the same values.
    source_type = zone.get("type-v2") or zone.get("type")
    name = zone.get("name") or ""
    floating = _true(zone.get("floating")) or _true(zone.get("is-fixed")) or (
        parent_type == "layout-basic"
        and parent_has_flow
        and source_type != "layout-flow"
    ) or parent_free_form
    item: Dict[str, Any] = {
        "id": zone_id,
        "type": "unsupported",
        **_geometry(zone, size),
        "floating": floating,
    }
    children = zone.findall("./zone")
    # A nested layout-basic (free-form) container positions its children by their own x/y/w/h (real Retail dashboards: a full-height
    # sheet on the left, two stacked on the right): keep document order by position (y, then x) and let the children float at those places.
    free_form = (
        source_type == "layout-basic" and parent_type is not None and len(children) >= 2
        and not any((c.get("type-v2") or c.get("type")) == "layout-flow" for c in children)
    )
    if free_form:
        children = sorted(children, key=lambda c: (_number(c.get("y")), _number(c.get("x"))))
    issue: Optional[Tuple[str, str, str]] = None
    if source_type in ("layout-basic", "layout-flow"):
        item["type"] = "container"
        item["children"] = [child.get("id") or "" for child in children]
        item["direction"] = "horizontal" if zone.get("param") == "horz" else "vertical"
    elif _is_nested_dashboard(zone, name, ctx):
        item["type"] = "dashboard"
        item["dashboard"] = name
        issue = (
            "amber",
            "zone_nested_dashboard",
            "a dashboard inside a dashboard is kept as a reference; the viewer links to it",
        )
    elif not source_type and name:
        item["type"] = "sheet"
        item["sheet"] = name
    elif source_type == "filter":
        item["type"] = "filter"
        item["field"] = _field_name(zone.get("param"), ctx)
        item["sheet"] = name
    elif source_type == "paramctrl":
        item["type"] = "parameter"
        item["field"] = _parameter_name(zone.get("param"), ctx)
    elif source_type in ("color", "size", "shape", "map"):
        item["type"] = "legend"
        item["field"] = _field_name(zone.get("param"), ctx)
        item["sheet"] = name
    elif source_type in ("text", "title"):
        item["type"] = "text"
        item["text"] = _text_runs(zone)
        runs = _run_styles(zone)
        if not runs and source_type == "title":
            # the dashboard title zone has no runs: Tableau prints the dashboard's own name
            dashboard_name = prefix.split("/")[0]
            item["text"] = dashboard_name
            runs = [{"text": dashboard_name}]
            item["titleOfDashboard"] = True
        if runs:
            item["runs"] = runs
    elif source_type == "bitmap":
        item["type"] = "image"
        item["src"] = zone.get("param") or ""
    elif source_type == "web":
        item["type"] = "web"
        item["url"] = zone.get("url") or ""
    elif source_type == "empty":
        item["type"] = "blank"
    elif source_type == "button":
        item["type"] = "button"
        issue = ("amber", "button_target_unmapped", "button target cannot be read yet")
    else:
        item["raw"] = source_type
        issue = (
            "red",
            "zone_unsupported",
            "Zone type %r is not supported; kept as an unsupported stub." % source_type,
        )
    out.append(item)
    entry_name = "%s/%s" % (prefix, zone_id)
    if issue is None:
        report.ensure("zone", entry_name)
    else:
        status, code, message = issue
        report.add("zone", entry_name, status, code=code, message=message)
    has_flow_child = source_type == "layout-basic" and any(
        (child.get("type-v2") or child.get("type")) == "layout-flow"
        for child in children
    )
    for child in children:
        _walk_zone(
            child, source_type, prefix, size, ctx, report, out,
            parent_has_flow=has_flow_child, parent_free_form=free_form,
        )


def _zone_list(
    zones_el: Any,
    prefix: str,
    size: Dict[str, Any],
    ctx: Dict[str, Any],
    report: Any,
) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    out: List[Dict[str, Any]] = []
    if zones_el is None:
        return out, None
    top_zones = zones_el.findall("./zone")
    for zone in top_zones:
        _walk_zone(zone, None, prefix, size, ctx, report, out)
    root = (top_zones[0].get("id") or None) if top_zones else None
    return out, root


def parse_dashboard(el: Any, ctx: Dict[str, Any], report: Any) -> Dict[str, Any]:
    """Convert one dashboard, flattening its main and device zone trees."""
    name = el.get("name") or ""
    size = _size(el)
    report.ensure("dashboard", name)
    zones, root = _zone_list(el.find("zones"), name, size, ctx, report)
    device_layouts: List[Dict[str, Any]] = []
    for device_el in el.findall("./devicelayouts/devicelayout"):
        device_name = device_el.get("name") or ""
        entry_name = "%s/%s" % (name, device_name)
        device_size = _size(device_el, device=True)
        report.ensure("device", entry_name)
        device_zones, device_root = _zone_list(
            device_el.find("zones"), entry_name, device_size, ctx, report
        )
        device_layouts.append({
            "device": device_name.lower(),
            "root": device_root,
            "size": device_size,
            "zones": device_zones,
        })
    return {
        "name": name,
        "size": size,
        "root": root,
        "zones": zones,
        "deviceLayouts": device_layouts,
    }


def _unique(values: List[str]) -> List[str]:
    return list(dict.fromkeys(values))


def _action_sources(action: Any, ctx: Dict[str, Any]) -> List[str]:
    sheets: List[str] = []
    for source in action.findall("./source"):
        worksheet = source.get("worksheet")
        dashboard = source.get("dashboard")
        if worksheet:
            # A sheet source does not necessarily have a dashboard attribute.
            sheets.append(worksheet)
        elif dashboard:
            sheets.extend(ctx.get("dashboards", {}).get(dashboard, []))
    return _unique(sheets)


def _command_params(command_el: Any) -> Dict[str, List[str]]:
    params: Dict[str, List[str]] = {}
    if command_el is None:
        return params
    for param in command_el.findall("./param"):
        name = param.get("name")
        if name:
            params.setdefault(name, []).append(param.get("value") or "")
    return params


def _command_value(params: Dict[str, List[str]], names: Tuple[str, ...]) -> str:
    for name in names:
        values = params.get(name, [])
        if values:
            return values[0]
    return ""


def _action_targets(
    params: Dict[str, List[str]], source: List[str], ctx: Dict[str, Any]
) -> List[str]:
    target_values = params.get("target", [])
    if not target_values:
        return []
    target = target_values[0]
    if not target:
        return []
    dashboards = ctx.get("dashboards", {})
    if target in dashboards:
        sheets = dashboards.get(target, [])
        excluded = set(params.get("exclude", []))
        source_set = set(source)
        return [
            sheet for sheet in _unique(list(sheets))
            if sheet not in excluded and sheet not in source_set
        ]
    # A single worksheet target is kept even when it is also a source sheet.
    if target in ctx.get("sheet_names", []):
        return [target]
    return []


def _action_fields(params: Dict[str, List[str]]) -> List[str]:
    if any(value == "all" for value in params.get("special-fields", [])):
        return []
    # Real workbooks may provide only field-captions instead of source-field-names.
    for key in ("source-field-names", "field-captions"):
        fields: List[str] = []
        for value in params.get(key, []):
            fields.extend(part.strip() for part in value.split(",") if part.strip())
        if fields:
            return fields
    return []


def _action_item(
    name: str,
    action_type: str,
    source: List[str],
    targets: List[str],
    on: str,
    fields: List[str],
    clear: str,
    url: str = "",
) -> Dict[str, Any]:
    return {
        "name": name,
        "type": action_type,
        "source": source,
        "targets": targets,
        "on": on,
        "fields": fields,
        "clear": clear,
        "url": url,
    }


def parse_actions(root: Any, ctx: Dict[str, Any], report: Any) -> List[Dict[str, Any]]:
    """Convert workbook actions in document order."""
    actions: List[Dict[str, Any]] = []
    for action in root.findall("./actions/action"):
        name = action.get("caption") or action.get("name") or ""
        command_el = action.find("command")
        command = (command_el.get("command") or "") if command_el is not None else ""
        params = _command_params(command_el)
        link = action.find(".//link")
        activation = action.find("activation")
        activation_type = activation.get("type") if activation is not None else None
        on = {"on-select": "select", "on-hover": "hover", "on-menu": "menu"}.get(
            activation_type, "select"
        )
        clear = (
            "show_all"
            if activation is not None and _true(activation.get("auto-clear"))
            else "keep"
        )
        source = _action_sources(action, ctx)
        fields = _action_fields(params)
        targets = _action_targets(params, source, ctx)
        if command in ("tsc:tsl-filter", "tsc:brush"):
            item = _action_item(
                name,
                "filter" if command == "tsc:tsl-filter" else "highlight",
                source, targets, on, fields, clear,
            )
            report.ensure("action", name)
        elif link is not None and link.get("kind") == "url":
            item = _action_item(
                name, "url", source, [], on, fields, clear,
                link.get("expression") or "",
            )
            report.ensure("action", name)
        elif command == "tabdoc:goto-sheet":
            sheet = _command_value(params, ("sheet",))
            item = _action_item(
                name, "goto_sheet", source, [sheet] if sheet else [], on, fields, clear
            )
            item["targetMode"] = "tab"
            report.ensure("action", name)
        elif command.startswith("tsc:set-"):
            is_parameter = command == "tsc:set-parameter"
            item = _action_item(
                name, "parameter" if is_parameter else "set",
                source, [], on, fields, clear,
            )
            if is_parameter:
                target = _command_value(params, ("target", "parameter", "param"))
                item["param"] = _parameter_name(target, ctx)
            else:
                target = _command_value(params, ("target", "set"))
                item["set"] = _raw_ref_name(target)
            item["raw"] = command
            report.add(
                "action", name, "red", code="action_unsupported",
                message="Action command %r is not supported; its action data is kept." % command,
            )
        else:
            item = _action_item(name, "unsupported", source, targets, on, fields, clear)
            item["raw"] = command
            report.add(
                "action", name, "red", code="action_unsupported",
                message="Action command %r is not supported; kept as an unsupported stub." % command,
            )
        actions.append(item)
    return actions
