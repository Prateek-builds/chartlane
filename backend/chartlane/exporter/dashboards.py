# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export ChartLane dashboards, zone trees, device layouts, and workbook actions."""

from typing import Any, Dict, List, Optional, Tuple

from lxml import etree

from .pills import pill_ref


def _text(value: Any) -> str:
    if value is None:
        return ""
    return value if isinstance(value, str) else str(value)


def _int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _size_element(size: Dict[str, Any], device: bool = False) -> Any:
    element = etree.Element("size")
    mode = size.get("mode") or "automatic"
    element.set("sizing-mode", _text(mode))
    if mode == "fixed":
        element.set("minwidth", str(_int(size.get("w"))))
        element.set("minheight", str(_int(size.get("h"))))
    elif mode == "range":
        for key, attribute in (
            ("minW", "minwidth"),
            ("minH", "minheight"),
            ("maxW", "maxwidth"),
            ("maxH", "maxheight"),
        ):
            element.set(attribute, str(_int(size.get(key))))
    elif device:
        element.set("minheight", str(_int(size.get("h"))))
    return element


def _geometry(zone: Dict[str, Any], size: Dict[str, Any]) -> Dict[str, int]:
    values = {key: _int(zone.get(key)) for key in ("x", "y", "w", "h")}
    if size.get("mode") != "fixed":
        return values

    width, height = _int(size.get("w")), _int(size.get("h"))

    def inverse(value: int, total: int) -> int:
        # The importer computes round(value * total / 100000).
        return int(round(value * 100000 / total)) if total else 0

    return {
        "x": inverse(values["x"], width),
        "y": inverse(values["y"], height),
        "w": inverse(values["w"], width),
        "h": inverse(values["h"], height),
    }


def _dashboard_items(dashboards: Any) -> List[Tuple[str, Dict[str, Any]]]:
    if hasattr(dashboards, "items"):
        return [(_text(name), dash) for name, dash in dashboards.items()]
    return [
        (_text(dash.get("name")), dash)
        for dash in (dashboards or [])
        if isinstance(dash, dict)
    ]


def _dashboard_sheets(dash: Dict[str, Any]) -> List[str]:
    names = [
        _text(zone.get("sheet"))
        for zone in (dash.get("zones") or [])
        if zone.get("type") == "sheet" and zone.get("sheet")
    ]
    return list(dict.fromkeys(names))


def _field_ref(ctx: Any, sheet_name: str, field: str) -> str:
    if not field:
        return ""
    sheets = ctx.workbook.get("sheets") or {}
    sheet = sheets.get(sheet_name) or {}
    ds_id = sheet.get("datasource")
    if ds_id not in ctx.ds_internal:
        ds_id = None
        for candidate in ctx.ds_internal:
            if field in ctx.physical.get(candidate, set()) or (
                candidate,
                field,
            ) in ctx.calc_internal:
                ds_id = candidate
                break
    if ds_id is None:
        # An unqualified parameter is returned verbatim by the importer.  This
        # also retains fields on a dashboard whose worksheet is unavailable.
        return field
    pill = {
        "field": field,
        "agg": "NONE",
        "discrete": True,
        "date": None,
        "tableCalc": None,
    }
    return pill_ref(ctx, ds_id, pill)


def _parameter_ref(ctx: Any, caption: str) -> str:
    internal = ctx.param_internal.get(caption)
    if internal is None:
        return caption
    return "[Parameters].[{}]".format(internal)


def _zone_element(
    ctx: Any,
    prefix: str,
    item: Dict[str, Any],
    size: Dict[str, Any],
    is_root: bool,
) -> Optional[Any]:
    zone_id = _text(item.get("id"))
    kind = item.get("type")
    if kind == "unsupported":
        ctx.note(
            "zone",
            "%s/%s" % (prefix, zone_id),
            "red",
            "not_exported",
            "Unsupported dashboard zone {!r} was not exported.".format(
                item.get("raw")
            ),
        )
        return None

    element = etree.Element("zone")
    element.set("id", zone_id)
    for key, value in _geometry(item, size).items():
        element.set(key, str(value))
    if item.get("floating"):
        element.set("floating", "true")

    if kind == "container":
        element.set("type-v2", "layout-basic" if is_root else "layout-flow")
        element.set(
            "param", "horz" if item.get("direction") == "horizontal" else "vert"
        )
    elif kind == "sheet":
        # Sheet zones are identified by their name and deliberately have no type.
        element.set("name", _text(item.get("sheet")))
    elif kind in ("filter", "legend"):
        element.set("type-v2", "filter" if kind == "filter" else "color")
        element.set("name", _text(item.get("sheet")))
        reference = _field_ref(
            ctx, _text(item.get("sheet")), _text(item.get("field"))
        )
        if reference:
            element.set("param", reference)
    elif kind == "parameter":
        element.set("type-v2", "paramctrl")
        reference = _parameter_ref(ctx, _text(item.get("field")))
        if reference:
            element.set("param", reference)
    elif kind == "text":
        element.set("type-v2", "text")
        formatted = etree.SubElement(element, "formatted-text")
        runs = item.get("runs") if not item.get("titleOfDashboard") else None
        for spec in runs or [{"text": item.get("text")}]:          # rich text: one <run> per entry with its formatting
            run = etree.SubElement(formatted, "run")
            run.text = _text(spec.get("text"))
            if spec.get("fontSize") is not None:
                run.set("fontsize", str(spec["fontSize"]))
            for key in ("bold", "italic", "underline"):
                if spec.get(key) is not None:
                    run.set(key, "true" if spec[key] else "false")
            if spec.get("color"):
                run.set("fontcolor", spec["color"])
            if spec.get("fontName"):
                run.set("fontname", spec["fontName"])
            if spec.get("align"):
                run.set("fontalignment", spec["align"])
    elif kind == "image":
        element.set("type-v2", "bitmap")
        element.set("param", _text(item.get("src")))
    elif kind == "web":
        element.set("type-v2", "web")
        element.set("url", _text(item.get("url")))
    elif kind == "blank":
        element.set("type-v2", "empty")
    elif kind == "button":
        element.set("type-v2", "button")
    else:
        ctx.note(
            "zone",
            "%s/%s" % (prefix, zone_id),
            "red",
            "not_exported",
            "Dashboard zone type {!r} cannot be exported.".format(kind),
        )
        return None
    return element


def _zones_element(
    ctx: Any,
    prefix: str,
    zones: List[Dict[str, Any]],
    root_id: Any,
    size: Dict[str, Any],
) -> Any:
    element = etree.Element("zones")
    zone_list = list(zones or [])
    by_id = {_text(zone.get("id")): zone for zone in zone_list}
    emitted: set = set()

    def build(item: Dict[str, Any], is_root: bool) -> Optional[Any]:
        marker = id(item)
        if marker in emitted:
            return None
        emitted.add(marker)
        zone_el = _zone_element(ctx, prefix, item, size, is_root)
        if zone_el is None:
            return None
        if item.get("type") == "container":
            for child_id in item.get("children") or []:
                child = by_id.get(_text(child_id))
                if child is not None:
                    child_el = build(child, False)
                    if child_el is not None:
                        zone_el.append(child_el)
        return zone_el

    root_item = by_id.get(_text(root_id)) if root_id is not None else None
    if root_item is None and root_id is None and zone_list:
        root_item = zone_list[0]
    if root_item is not None:
        root_el = build(root_item, True)
        if root_el is not None:
            element.append(root_el)

    # Preserve any additional top-level trees.  Floating siblings of a flow are
    # already direct children of the basic root through its ``children`` list.
    for item in zone_list:
        item_el = build(item, item is root_item)
        if item_el is not None:
            element.append(item_el)
    return element


def dashboard_element(ctx: Any, name: str, dash: Dict[str, Any]) -> Any:
    element = etree.Element("dashboard")
    element.set("name", name)
    size = dash.get("size") or {"mode": "automatic"}
    element.append(_size_element(size))
    element.append(
        _zones_element(ctx, name, dash.get("zones") or [], dash.get("root"), size)
    )

    layouts = dash.get("deviceLayouts") or []
    if layouts:
        layouts_el = etree.SubElement(element, "devicelayouts")
        for layout in layouts:
            device_name = _text(layout.get("device"))
            device_el = etree.SubElement(layouts_el, "devicelayout")
            device_el.set("name", device_name)
            device_size = layout.get("size") or {"mode": "automatic", "h": 0}
            device_el.append(_size_element(device_size, device=True))
            device_el.append(
                _zones_element(
                    ctx,
                    "%s/%s" % (name, device_name),
                    layout.get("zones") or [],
                    layout.get("root"),
                    device_size,
                )
            )
    return element


def _add_field_params(command: Any, fields: List[Any]) -> None:
    if fields:
        for field in fields:
            param = etree.SubElement(command, "param")
            param.set("name", "field-captions")
            param.set("value", _text(field))
    else:
        param = etree.SubElement(command, "param")
        param.set("name", "special-fields")
        param.set("value", "all")


def _target_params(
    ctx: Any,
    action: Dict[str, Any],
    sheet_map: Dict[str, List[str]],
    sheet_names: set,
) -> List[Tuple[str, str]]:
    targets = [_text(target) for target in (action.get("targets") or [])]
    if not targets:
        return []
    if (
        len(targets) == 1
        and targets[0] in sheet_names
        and targets[0] not in sheet_map
    ):
        return [("target", targets[0])]

    source = set(_text(sheet) for sheet in (action.get("source") or []))
    for dashboard, sheets in sheet_map.items():
        excludes = [sheet for sheet in sheets if sheet not in targets]
        excluded = set(excludes)
        imported = [
            sheet
            for sheet in sheets
            if sheet not in excluded and sheet not in source
        ]
        if imported == targets:
            params = [("target", dashboard)]
            params.extend(("exclude", sheet) for sheet in excludes)
            return params

    ctx.note(
        "action",
        _text(action.get("name")),
        "amber",
        "not_exported",
        "Action targets {!r} cannot be represented by one Tableau target.".format(
            targets
        ),
    )
    return []


def actions_element(ctx: Any, dashboards: Any) -> Optional[Any]:
    items = _dashboard_items(dashboards)
    sheet_map = {name: _dashboard_sheets(dash) for name, dash in items}
    sheet_names = set((ctx.workbook.get("sheets") or {}).keys())
    root = etree.Element("actions")
    emitted: set = set()
    count = 0

    for dashboard_name, dash in items:
        for action in dash.get("actions") or []:
            if not isinstance(action, dict) or id(action) in emitted:
                continue
            emitted.add(id(action))
            action_type = action.get("type")
            supported = {
                "filter",
                "highlight",
                "url",
                "goto_sheet",
                "parameter",
                "set",
                "unsupported",
            }
            if action_type not in supported:
                ctx.note(
                    "action",
                    _text(action.get("name")),
                    "red",
                    "not_exported",
                    "Action type {!r} cannot be exported.".format(action_type),
                )
                continue

            name = _text(action.get("name"))
            action_el = etree.SubElement(root, "action")
            action_el.set("caption", name)
            action_el.set("name", name)
            activation = etree.SubElement(action_el, "activation")
            activation.set(
                "auto-clear", "true" if action.get("clear") == "show_all" else "false"
            )
            activation.set(
                "type",
                {"select": "on-select", "hover": "on-hover", "menu": "on-menu"}.get(
                    action.get("on"), "on-select"
                ),
            )

            source = [_text(sheet) for sheet in (action.get("source") or [])]
            if dashboard_name in sheet_map and source == sheet_map[dashboard_name]:
                source_el = etree.SubElement(action_el, "source")
                source_el.set("dashboard", dashboard_name)
            else:
                for sheet in source:
                    source_el = etree.SubElement(action_el, "source")
                    source_el.set("worksheet", sheet)

            commands = {
                "filter": "tsc:tsl-filter",
                "highlight": "tsc:brush",
                "url": "tsc:tsl-url",
                "goto_sheet": "tabdoc:goto-sheet",
                "parameter": "tsc:set-parameter",
                "set": "tsc:set-set",
            }
            command_name = _text(action.get("raw")) if action_type == "unsupported" else ""
            if action_type in ("parameter", "set"):
                command_name = _text(action.get("raw")) or commands[action_type]
            else:
                command_name = command_name or commands.get(action_type, "")
            command = etree.SubElement(action_el, "command")
            command.set("command", command_name)
            _add_field_params(command, list(action.get("fields") or []))

            if action_type in ("filter", "highlight", "unsupported"):
                for param_name, value in _target_params(
                    ctx, action, sheet_map, sheet_names
                ):
                    param = etree.SubElement(command, "param")
                    param.set("name", param_name)
                    param.set("value", value)
            elif action_type == "url":
                link = etree.SubElement(action_el, "link")
                link.set("expression", _text(action.get("url")))
                link.set("kind", "url")
            elif action_type == "goto_sheet":
                targets = list(action.get("targets") or [])
                if len(targets) > 1:
                    ctx.note(
                        "action",
                        name,
                        "amber",
                        "not_exported",
                        "A go-to-sheet action can retain only its first target.",
                    )
                if targets:
                    param = etree.SubElement(command, "param")
                    param.set("name", "sheet")
                    param.set("value", _text(targets[0]))
            elif action_type == "parameter":
                param = etree.SubElement(command, "param")
                param.set("name", "target")
                param.set("value", _parameter_ref(ctx, _text(action.get("param"))))
            elif action_type == "set":
                param = etree.SubElement(command, "param")
                param.set("name", "target")
                param.set("value", _text(action.get("set")))
            count += 1

    return root if count else None
