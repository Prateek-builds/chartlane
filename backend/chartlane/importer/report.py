# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Conversion report entries and standalone Markdown/HTML renderers."""
import html
from typing import Any, Dict, List, Optional, Set, Tuple

_STATUSES = ("green", "amber", "red")
_RANK = {"green": 0, "amber": 1, "red": 2}
_TABLE_HEAD = (
    "<thead><tr><th>Kind</th><th>Name</th><th>Status</th>"
    "<th>Code</th><th>Message</th></tr></thead>"
)
_SUMMARY_TABLE_HEAD = (
    "<thead><tr><th>Code</th><th>Status</th><th>Count</th>"
    "<th>Entries</th><th>Action</th></tr></thead>"
)

GENERIC_ACTION = "Review this element; it is not imported as it is."
_PHASE_ONE_ACTION = "Not supported in phase one: rebuild this element with supported features."
ACTIONS: Dict[str, str] = {
    "connection_unsupported": (
        "ChartLane connects to Exasol, Trino, MySQL and Postgres only: move the data "
        "to one of them (or an extract) and reconnect the workbook, then import again."
    ),
    "cross_connection_join": (
        "ChartLane joins inside one connection only: do the join in SQL or in the warehouse."
    ),
    "union_not_supported": "Do the union in SQL (custom SQL) and reconnect.",
    "relationships_not_in_phase_one": (
        "Relationships are not in phase one: replace them by a join in custom SQL "
        "or one denormalised table."
    ),
    "multiple_datasources_in_sheet": "Blending is not in phase one: join the sources in SQL.",
    "blend_not_in_phase_one": "Blending is not in phase one: join the sources in SQL.",
    "set_not_supported": "Recreate this set as a member list or as a filter.",
    "extract_no_origin": (
        "Static extract: reconnect the data source to its live database and import "
        "again, or accept a one-time snapshot."
    ),
    "tde_not_supported": "Legacy .tde extract: refresh from the source after import.",
    "hyper_unavailable": (
        "The Hyper API is not installed on this host: import on an x86_64 host "
        "or re-save the extract as live."
    ),
    "spatial_function_not_supported": (
        "Spatial functions (MAKEPOINT, DISTANCE, BUFFER ...) are not supported in phase one: replace the calculation or compute it in the warehouse."
    ),
    "sheet_datasource_defaulted": "The sheet has no fields and no data source in the file; nothing to do unless you add fields to it.",
    "default_sort_not_mapped": "A default sort order of a field is not imported; set the sort in the sheet instead.",
    "color_by_measure_names_dropped": "Colour by Measure Names is not imported here; colour the measures in the sheet if you need it.",
    "blend_links_default": "Blended sheet: ChartLane links the sources by their same-named dimensions; check that these are the fields you linked in Tableau.",
    "cross_connection_join": "The join spans several connections and runs through federation: make sure every connection is reachable from ChartLane.",
    "calc_cycle": "These calculated fields refer to each other in a loop: break the loop in Tableau before importing.",
    "zone_nested_dashboard": "A dashboard inside a dashboard is kept as a reference; open the inner dashboard from the link.",
    "extract_file_missing": (
        "The extract file is not in the file: ChartLane refreshes it from the origin after import."
    ),
    "credentials_needed": (
        "An administrator must add the connection credentials to the data source."
    ),
    "style_unmapped": (
        "These formatting settings are not imported yet; they need a real sample "
        "to map (see Needs a real sample)."
    ),
    "folders_not_mapped": "Display folders are not imported; fields are listed flat.",
    "datasource_not_registered": (
        "The data source could not be published; publish it separately and link the workbook."
    ),
    "trend_line_not_supported": _PHASE_ONE_ACTION,
    "forecast_not_supported": _PHASE_ONE_ACTION,
    "mark_unsupported": _PHASE_ONE_ACTION,
    "zone_unsupported": _PHASE_ONE_ACTION,
    "action_unsupported": _PHASE_ONE_ACTION,
    "published_source_reference": (
        "Import or publish the referenced published data source first, then link it."
    ),
}


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _report_extras(entries: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Group actionable entries and collect style attributes needing a sample."""
    groups: Dict[str, Dict[str, Any]] = {}
    seen: Dict[str, Set[str]] = {}
    samples: Set[str] = set()

    for entry in entries:
        raw_code = entry.get("code")
        if raw_code == "style_unmapped":
            _, separator, attributes = _text(entry.get("message")).partition(": ")
            if separator:
                for attribute in attributes.split(", "):
                    attribute = attribute.strip()
                    if attribute:
                        samples.add(attribute)

        status = entry.get("status")
        if status not in ("amber", "red") or not raw_code:
            continue
        code = _text(raw_code)
        group = groups.get(code)
        if group is None:
            group = {
                "code": code,
                "status": status,
                "count": 0,
                "entries": [],
                "action": ACTIONS.get(code, GENERIC_ACTION),
            }
            groups[code] = group
            seen[code] = set()

        group["count"] += 1
        if _RANK[status] > _RANK[group["status"]]:
            group["status"] = status
        label = "{0} {1}".format(_text(entry.get("kind")), _text(entry.get("name")))
        if label not in seen[code]:
            seen[code].add(label)
            group["entries"].append(label)

    summary = list(groups.values())
    summary.sort(
        key=lambda item: (
            0 if item["status"] == "red" else 1,
            -item["count"],
            item["code"],
        )
    )
    return summary, sorted(samples)


def _hyper_available() -> bool:
    """Shown in the report header so a missing Hyper API is visible, not silent."""
    try:
        from chartlane.importer import hyper

        return bool(hyper.available())
    except Exception:
        return False


class Report:
    """Entries describing how each source element was imported."""

    def __init__(self, file: str, kind: str) -> None:
        self.file = file
        self.kind = kind
        self.entries: List[Dict[str, Any]] = []
        self.inventory: Dict[str, int] = {}

    def add(self, kind: str, name: str, status: str,
            code: Optional[str] = None, message: str = "") -> None:
        if status not in _STATUSES:
            raise ValueError("status must be green, amber or red")
        if status in ("amber", "red") and not code:
            raise ValueError("amber and red entries require a code")
        self.entries.append({
            "kind": kind,
            "name": name,
            "status": status,
            "code": code,
            "message": message if message is not None else "",
        })

    def ensure(self, kind: str, name: str) -> None:
        """Add a green entry unless this source element already has one."""
        if not any(e["kind"] == kind and e["name"] == name for e in self.entries):
            self.add(kind, name, "green")

    def to_dict(self) -> Dict[str, Any]:
        counts = {"green": 0, "amber": 0, "red": 0}
        status = "green"
        for entry in self.entries:
            entry_status = entry["status"]
            counts[entry_status] += 1
            if _RANK[entry_status] > _RANK[status]:
                status = entry_status
        summary, needs_real_sample = _report_extras(self.entries)
        return {
            "file": self.file,
            "kind": self.kind,
            "status": status,
            "hyperAvailable": _hyper_available(),
            "counts": counts,
            "entries": [dict(entry) for entry in self.entries],
            "inventory": dict(self.inventory),
            "summary": summary,
            "needsRealSample": needs_real_sample,
        }


def _markdown_entry(entry: Dict[str, Any]) -> str:
    text = "{0} {1}".format(_text(entry.get("kind")), _text(entry.get("name")))
    code = _text(entry.get("code"))
    message = _text(entry.get("message"))
    if code:
        text += ": " + code
    if message:
        text += (" - " if code else ": ") + message
    return "- " + text


def render_markdown(rep: Dict[str, Any]) -> str:
    counts = rep.get("counts") or {}
    entries = rep.get("entries") or []
    summary = rep.get("summary") or []
    needs_real_sample = rep.get("needsRealSample") or []
    status = _text(rep.get("status", "green"))
    lines = [
        "# ChartLane import report: {0} (overall status: {1})".format(
            _text(rep.get("file")), status),
        "",
        "Counts: {0} green, {1} amber, {2} red".format(
            _text(counts.get("green", 0)),
            _text(counts.get("amber", 0)),
            _text(counts.get("red", 0)),
        ),
        "",
        "## Summary",
        "",
    ]
    if summary:
        for item in summary:
            lines.append("- {0} ({1}, {2} ×): {3}".format(
                _text(item.get("code")),
                _text(item.get("status")),
                _text(item.get("count", 0)),
                _text(item.get("action")),
            ))
    else:
        lines.append("_None._")
    lines.append("")

    if needs_real_sample:
        lines.extend(["## Needs a real sample", ""])
        lines.extend("- " + _text(attribute) for attribute in needs_real_sample)
        lines.append("")

    for heading, entry_status in (("Red", "red"), ("Amber", "amber"), ("Green", "green")):
        lines.extend(["## " + heading, ""])
        selected = [e for e in entries if e.get("status") == entry_status]
        if selected:
            lines.extend(_markdown_entry(entry) for entry in selected)
        else:
            lines.append("_None._")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _status_class(status: str) -> str:
    return "status-" + status if status in _RANK else "status-unknown"


def _html_rows(entries: List[Dict[str, Any]]) -> str:
    rows = []
    for entry in entries:
        status = _text(entry.get("status"))
        rows.append(
            "<tr>"
            "<td>{0}</td><td>{1}</td>"
            '<td class="status {2}">{3}</td>'
            "<td><code>{4}</code></td><td>{5}</td>"
            "</tr>".format(
                html.escape(_text(entry.get("kind"))),
                html.escape(_text(entry.get("name"))),
                _status_class(status),
                html.escape(status),
                html.escape(_text(entry.get("code"))),
                html.escape(_text(entry.get("message"))),
            )
        )
    return "\n".join(rows)


def _html_summary_rows(summary: List[Dict[str, Any]]) -> str:
    if not summary:
        return '<tr><td colspan="5">None.</td></tr>'
    rows = []
    for item in summary:
        status = _text(item.get("status"))
        elements = "<br>".join(
            html.escape(_text(element)) for element in (item.get("entries") or [])
        )
        rows.append(
            "<tr><td><code>{0}</code></td>"
            '<td class="status {1}">{2}</td>'
            "<td>{3}</td><td>{4}</td><td>{5}</td></tr>".format(
                html.escape(_text(item.get("code"))),
                _status_class(status),
                html.escape(status),
                html.escape(_text(item.get("count", 0))),
                elements,
                html.escape(_text(item.get("action"))),
            )
        )
    return "\n".join(rows)


def render_html(rep: Dict[str, Any]) -> str:
    counts = rep.get("counts") or {}
    entries = rep.get("entries") or []
    summary = rep.get("summary") or []
    needs_real_sample = rep.get("needsRealSample") or []
    issues = [e for e in entries if e.get("status") != "green"]
    green = [e for e in entries if e.get("status") == "green"]

    file_text = html.escape(_text(rep.get("file")))
    kind_text = html.escape(_text(rep.get("kind")))
    status = _text(rep.get("status", "green"))
    status_text = html.escape(status)
    count_green = html.escape(_text(counts.get("green", 0)))
    count_amber = html.escape(_text(counts.get("amber", 0)))
    count_red = html.escape(_text(counts.get("red", 0)))

    parts = [
        "<!DOCTYPE html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>ChartLane import report: {0} - {1}</title>".format(file_text, status_text),
        "<style>",
        "body { font-family: system-ui, sans-serif; margin: 2rem; line-height: 1.4; }",
        "table { border-collapse: collapse; width: 100%; margin-bottom: 1rem; }",
        "th, td { border: 1px solid #cbd5e1; padding: .4rem .6rem; text-align: left; vertical-align: top; }",
        "th { background: #f1f5f9; }",
        ".status { font-weight: 700; }",
        ".status-red { color: #991b1b; background: #fee2e2; }",
        ".status-amber { color: #92400e; background: #fef3c7; }",
        ".status-green { color: #166534; background: #dcfce7; }",
        ".status-unknown { color: #475569; background: #e2e8f0; }",
        "details { margin-top: 1rem; }",
        "summary { cursor: pointer; }",
        "</style>",
        "</head>",
        "<body>",
        "<main>",
        "<h1>ChartLane import report: {0}</h1>".format(file_text),
        '<section class="summary">',
        "<h2>Summary</h2>",
        "<p>File: <strong>{0}</strong><br>Package kind: {1}<br>"
        'Overall status: <span class="status {2}">{3}</span><br>'
        "Counts: {4} green, {5} amber, {6} red</p>".format(
            file_text, kind_text, _status_class(status), status_text,
            count_green, count_amber, count_red),
        '<table class="issue-summary">',
        _SUMMARY_TABLE_HEAD,
        "<tbody>",
        _html_summary_rows(summary),
        "</tbody>",
        "</table>",
        "</section>",
    ]
    if needs_real_sample:
        parts.extend(['<section class="needs-real-sample">', "<h2>Needs a real sample</h2>", "<ul>"])
        parts.extend(
            "<li>{0}</li>".format(html.escape(_text(attribute)))
            for attribute in needs_real_sample
        )
        parts.extend(["</ul>", "</section>"])

    parts.extend([
        "<h2>Red and amber entries</h2>",
        "<table>",
        _TABLE_HEAD,
        "<tbody>",
        _html_rows(issues),
        "</tbody>",
        "</table>",
        '<details class="green-entries">',
        "<summary>Green entries ({0})</summary>".format(html.escape(str(len(green)))),
        "<table>",
        _TABLE_HEAD,
        "<tbody>",
        _html_rows(green),
        "</tbody>",
        "</table>",
        "</details>",
        "</main>",
        "</body>",
        "</html>",
    ])
    return "\n".join(parts) + "\n"
