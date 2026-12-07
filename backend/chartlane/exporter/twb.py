# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Assemble ChartLane workbooks as Tableau TWB documents and TWBX packages."""

import io
import zipfile
from typing import Any, Dict, List, Mapping, Optional, Tuple

from lxml import etree

from .dashboards import actions_element, dashboard_element
from .datasources import datasource_element, parameters_datasource
from .names import ExportContext
from .packaging import hyper_extract_files
from .pills import pill_ref
from .sheets import worksheet_element


USER_NAMESPACE = "http://www.tableausoftware.com/xml/user"
SOURCE_BUILD = "2023.1.0 (20231.23.0309.1544)"


def _parameter_card_param(
    ctx: ExportContext, sheet_name: str, entry: Any
) -> Optional[str]:
    """Resolve an imported parameter caption to its Tableau internal name."""
    if isinstance(entry, dict):
        caption = (
            entry.get("name")
            or entry.get("caption")
            or entry.get("parameter")
        )
    else:
        caption = entry

    internal = ctx.param_internal.get(caption)
    if internal is None and caption in ctx.param_internal.values():
        internal = str(caption)
    if internal is None:
        ctx.note(
            "worksheet",
            str(sheet_name),
            "amber",
            "not_exported",
            "Parameter card refers to unknown parameter %r" % (caption,),
        )
        return None
    return "[Parameters].[%s]" % internal


def _worksheet_window(
    ctx: ExportContext, name: str, sheet: Mapping[str, Any]
) -> etree._Element:
    """Build the window whose cards control filter and parameter visibility."""
    window = etree.Element(
        "window", {"class": "worksheet", "name": str(name)}
    )
    cards = etree.SubElement(window, "cards")
    edge = etree.SubElement(cards, "edge", {"name": "right"})
    strip = etree.SubElement(edge, "strip", {"size": "160"})

    ds_id = sheet.get("datasource")
    for flt in sheet.get("filters") or []:
        if not isinstance(flt, dict) or not flt.get("show"):
            continue
        field = flt.get("field")
        if not isinstance(field, dict):
            ctx.note(
                "worksheet",
                str(name),
                "amber",
                "not_exported",
                "A visible filter card has no exportable field pill",
            )
            continue
        etree.SubElement(
            strip,
            "card",
            {
                "pane-specification-id": "0",
                "param": pill_ref(ctx, ds_id, field),
                "type": "filter",
            },
        )

    for entry in sheet.get("parametersShown") or []:
        param = _parameter_card_param(ctx, str(name), entry)
        if param is not None:
            etree.SubElement(
                strip, "card", {"param": param, "type": "parameter"}
            )
    return window


def _worksheet_element(
    ctx: ExportContext, name: str, sheet: Mapping[str, Any]
) -> etree._Element:
    """Build a worksheet while retaining type-only named marks cards.

    The importer distinguishes named marks-card panes from anonymous dual-axis
    panes by a column-bearing child of ``encodings``. Tableau's empty text
    placeholder supplies that structure without a pill to decode, so it does
    not add a label or otherwise change the imported marks card.
    """
    element = worksheet_element(ctx, name, sheet)
    if sheet.get("marksCards"):
        for pane in element.findall("./table/panes/pane"):
            if pane.get("id") is None:
                continue
            encodings = pane.find("encodings")
            if encodings is None:
                encodings = etree.SubElement(pane, "encodings")
            if len(encodings) == 0:
                etree.SubElement(encodings, "text", {"column": ""})
    return element


def _build(workbook: Dict[str, Any]) -> Tuple[bytes, ExportContext]:
    ctx = ExportContext(workbook)
    root = etree.Element(
        "workbook",
        {
            "version": "18.1",
            "source-build": SOURCE_BUILD,
            "source-platform": "win",
        },
        nsmap={"user": USER_NAMESPACE},
    )

    datasources = etree.SubElement(root, "datasources")
    parameters = parameters_datasource(ctx)
    if parameters is not None:
        datasources.append(parameters)
    for datasource in workbook.get("datasources") or []:
        datasources.append(datasource_element(ctx, datasource))

    sheets = workbook.get("sheets") or {}
    worksheets = etree.SubElement(root, "worksheets")
    for name, sheet in sheets.items():
        worksheets.append(_worksheet_element(ctx, name, sheet))

    dashboards = workbook.get("dashboards") or {}
    dashboard_container = etree.SubElement(root, "dashboards")
    for name, dashboard in dashboards.items():
        dashboard_container.append(dashboard_element(ctx, name, dashboard))

    actions = actions_element(ctx, dashboards)
    if actions is not None:
        root.append(actions)

    windows = etree.SubElement(root, "windows")
    for name, sheet in sheets.items():
        windows.append(_worksheet_window(ctx, name, sheet))
    for name in dashboards:
        etree.SubElement(
            windows,
            "window",
            {"class": "dashboard", "name": str(name)},
        )

    xml = etree.tostring(root, xml_declaration=True, encoding="utf-8")
    return xml, ctx


def export_twb(
    workbook: Dict[str, Any]
) -> Tuple[bytes, List[Dict[str, Any]]]:
    """Export a ChartLane workbook as a UTF-8 TWB document."""
    xml, ctx = _build(workbook)
    return xml, ctx.report


def _twb_entry_name(workbook: Mapping[str, Any], name: Optional[str]) -> str:
    base = str(name or workbook.get("name") or "workbook")
    if base.lower().endswith(".twbx"):
        base = base[:-5]
    elif base.lower().endswith(".twb"):
        base = base[:-4]
    return base + ".twb"


def export_twbx(
    workbook: Dict[str, Any],
    name: Optional[str] = None,
    extra_files: Optional[Mapping[str, bytes]] = None,
) -> Tuple[bytes, List[Dict[str, Any]]]:
    """Export a TWBX, placing the TWB first and package assets after it."""
    xml, ctx = _build(workbook)
    buffer = io.BytesIO()
    with zipfile.ZipFile(
        buffer, mode="w", compression=zipfile.ZIP_DEFLATED
    ) as package:
        package.writestr(_twb_entry_name(workbook, name), xml)
        for path, data in (extra_files or {}).items():
            package.writestr(str(path), bytes(data))
        for path, data in hyper_extract_files(workbook, ctx):
            package.writestr(path, data)
    return buffer.getvalue(), ctx.report
