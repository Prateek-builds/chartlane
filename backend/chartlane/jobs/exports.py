# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export workbook views as images, PDFs, PowerPoint, CSV, or Excel workbooks."""
import csv
import inspect
import io
import os
import threading
from typing import Any, Dict, List, Optional, Tuple

from openpyxl import Workbook
from openpyxl.styles import Font
from PIL import Image
from pptx import Presentation
from pptx.util import Inches, Pt
from sqlalchemy.orm import Session

from chartlane.jobs import query_exec, render
from chartlane.server import security
from chartlane.server.config import get_settings
from chartlane.server.content_common import KINDS, load_item
from chartlane.server.content_read import get_content
from chartlane.server.errors import BadInput, NotFound, ServerError
from chartlane.server.events import log_event


class BadGateway(ServerError):
    """The headless renderer could not produce the requested export."""

    status = 502


class RenderUnavailable(BadGateway):
    """The current host cannot run image or PDF rendering at all."""

    status = 503


class Busy(ServerError):
    """The process has no render capacity available within the wait limit."""

    status = 503


class ExportResult(tuple):
    """A backward-compatible three-tuple with optional response headers."""

    headers: Dict[str, str]

    def __new__(
        cls, filename: str, mimetype: str, payload: bytes,
        headers: Optional[Dict[str, str]] = None,
    ) -> "ExportResult":
        instance = tuple.__new__(cls, (filename, mimetype, payload))
        instance.headers = dict(headers or {})
        return instance


_RENDER_SLOTS = threading.BoundedSemaphore(2)
_RENDER_WAIT_SECONDS = 30

_MIMETYPES = {
    "png": "image/png",
    "pdf": "application/pdf",
    "pptx": (
        "application/vnd.openxmlformats-officedocument."
        "presentationml.presentation"
    ),
    "csv": "text/csv; charset=utf-8",
    "xlsx": (
        "application/vnd.openxmlformats-officedocument."
        "spreadsheetml.sheet"
    ),
    "underlying": "text/csv; charset=utf-8",
}
_IMAGE_FORMATS = frozenset({"png", "pdf", "pptx"})
_DATA_FORMATS = frozenset({"csv", "xlsx"})
_SPECIAL_FIELDS = frozenset({":Measure Names", ":Measure Values"})


def _view_kind(content: Dict[str, Any], view: str) -> Optional[str]:
    """Return the current content's kind for a view, if it exists."""
    if not isinstance(content, dict):
        return None
    for section, kind in (("sheets", "sheet"), ("dashboards", "dashboard")):
        entries = content.get(section)
        if isinstance(entries, dict) and view in entries:
            return kind
        if isinstance(entries, list):
            for entry in entries:
                if isinstance(entry, dict) and entry.get("name") == view:
                    return kind
    return None


def _safe_filename(workbook_name: str, view: str, fmt: str) -> str:
    """Build an attachment filename without path or header control characters."""
    if fmt == "underlying":
        raw = "%s - %s - underlying data.csv" % (workbook_name, view)
    else:
        raw = "%s - %s.%s" % (workbook_name, view, fmt)
    return "".join(
        char if char.isalnum() or char in " .-_" else "_" for char in raw
    )


def _render_export(
    db: Session, cur: Any, workbook_id: int, view: str, fmt: str,
    scale: Optional[float] = None,
    filters: Optional[str] = None,
) -> bytes:
    """Render with a temporary caller session and bounded process concurrency."""
    if not _RENDER_SLOTS.acquire(timeout=_RENDER_WAIT_SECONDS):
        raise Busy("too many views are being rendered; try again later")

    auth_session = None
    try:
        token, auth_session = security.issue_session(
            db, cur.user, cur.site.id, get_settings()
        )
        db.commit()   # the browser signs in through ANOTHER connection: the token must be visible
        try:
            kwargs: Dict[str, Any] = {}
            if filters:
                kwargs["filters"] = filters
            if scale is not None:
                try:
                    parameters = inspect.signature(render.render_view).parameters
                    supports_scale = "scale" in parameters or any(
                        parameter.kind == inspect.Parameter.VAR_KEYWORD
                        for parameter in parameters.values()
                    )
                except (TypeError, ValueError):
                    supports_scale = False
                if supports_scale:
                    kwargs["scale"] = scale
            return render.render_view(
                workbook_id, view, fmt, token, **kwargs
            )
        except render.RenderUnavailable as exc:
            raise RenderUnavailable(
                "Exports run on the worker: image rendering is not available "
                "on this host (%s)" % exc
            ) from exc
        except render.RenderError as exc:
            raise BadGateway(str(exc)) from exc
    finally:
        try:
            if auth_session is not None:
                security.revoke_session(db, auth_session.id)
                db.commit()
        finally:
            _RENDER_SLOTS.release()


def _pptx_bytes(workbook_name: str, view: str, png: bytes) -> bytes:
    """Build a one-slide 16:9 deck with a title and an aspect-fitted PNG."""
    presentation = Presentation()
    presentation.slide_width = Inches(40 / 3)
    presentation.slide_height = Inches(15 / 2)
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])

    margin = Inches(0.35)
    title = slide.shapes.add_textbox(
        margin, Inches(0.2), presentation.slide_width - 2 * margin, Inches(0.6)
    )
    title.text_frame.text = "%s - %s" % (workbook_name, view)
    paragraph = title.text_frame.paragraphs[0]
    paragraph.font.size = Pt(24)
    paragraph.font.bold = True

    with Image.open(io.BytesIO(png)) as image:
        pixel_width, pixel_height = image.size
    picture_top = Inches(1.0)
    available_width = presentation.slide_width - 2 * margin
    available_height = presentation.slide_height - picture_top - margin
    ratio = min(
        available_width / pixel_width, available_height / pixel_height
    )
    picture_width = max(1, int(pixel_width * ratio))
    picture_height = max(1, int(pixel_height * ratio))
    left = int((presentation.slide_width - picture_width) / 2)
    top = int(picture_top + (available_height - picture_height) / 2)
    slide.shapes.add_picture(
        io.BytesIO(png), left, top,
        width=picture_width, height=picture_height,
    )

    output = io.BytesIO()
    presentation.save(output)
    return output.getvalue()


def _result_table(result: Dict[str, Any]) -> Tuple[List[str], List[List[Any]]]:
    """Convert a QueryResult into ordered headers and row values."""
    columns = result.get("columns") or []
    raw_names = [
        column.get("name", "") if isinstance(column, dict) else str(column)
        for column in columns
    ]
    headers = ["" if name is None else str(name) for name in raw_names]

    rows: List[List[Any]] = []
    for row in result.get("rows") or []:
        if isinstance(row, dict):
            rows.append([row.get(name) for name in raw_names])
        else:
            rows.append(list(row))
    return headers, rows


def _csv_bytes(headers: List[str], rows: List[List[Any]]) -> bytes:
    """Serialize tabular data as UTF-8 CSV with an Excel-compatible BOM."""
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(headers)
    writer.writerows(rows)
    return output.getvalue().encode("utf-8-sig")


def _worksheet_title(view: str) -> str:
    """Return a valid Excel worksheet title of at most 31 characters."""
    title = "".join(
        "_" if char in "[]:*?/\\" else char for char in view
    )[:31]
    return title or "Sheet"


def _xlsx_bytes(view: str, headers: List[str], rows: List[List[Any]]) -> bytes:
    """Serialize tabular data without converting numeric cell values to text."""
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = _worksheet_title(view)
    if headers:
        worksheet.append(headers)
        for cell in worksheet[1]:
            cell.font = Font(bold=True)
    for row in rows:
        worksheet.append(row)
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def _sheet_spec(content: Dict[str, Any], view: str) -> Optional[Dict[str, Any]]:
    sheets = content.get("sheets")
    if isinstance(sheets, dict):
        sheet = sheets.get(view)
        return sheet if isinstance(sheet, dict) else None
    if isinstance(sheets, list):
        for sheet in sheets:
            if isinstance(sheet, dict) and sheet.get("name") == view:
                return sheet
    return None


def _underlying_sheet(sheet: Dict[str, Any]) -> Dict[str, Any]:
    """Build a disaggregated sheet containing every field used by the view."""
    fields: List[str] = []
    seen = set()

    def add(pill: Any) -> None:
        for _ in range(2):
            if isinstance(pill, dict):
                pill = pill.get("field")
        if (
            isinstance(pill, str)
            and pill
            and pill not in _SPECIAL_FIELDS
            and pill not in seen
        ):
            seen.add(pill)
            fields.append(pill)

    def add_all(pills: Any) -> None:
        values = pills if isinstance(pills, (list, tuple)) else [pills]
        for pill in values:
            add(pill)

    for key in ("columns", "rows"):
        add_all(sheet.get(key))
    marks = sheet.get("marks")
    if isinstance(marks, dict):
        for key in (
            "color", "size", "shape", "angle", "label", "detail", "path", "tooltip"
        ):
            add_all(marks.get(key))
    add_all(sheet.get("measureValues"))

    filters = sheet.get("filters", [])
    if isinstance(filters, dict):
        filter_specs = [filters] if "field" in filters else list(filters.values())
    elif isinstance(filters, (list, tuple)):
        filter_specs = filters
    else:
        filter_specs = [] if filters is None else [filters]
    for filter_spec in filter_specs:
        if isinstance(filter_spec, dict):
            add(filter_spec.get("field", filter_spec.get("pill")))
        else:
            add(filter_spec)

    return {
        "datasource": sheet.get("datasource"),
        "columns": [
            {
                "field": name,
                "agg": "NONE",
                "discrete": True,
                "date": None,
                "tableCalc": None,
                "alias": None,
            }
            for name in fields
        ],
        "rows": [],
        "marks": {
            "type": "text",
            "color": None,
            "size": None,
            "shape": None,
            "angle": None,
            "label": [],
            "detail": [],
            "tooltip": [],
        },
        "measureValues": [],
        "filters": filters,
        "sort": [],
        "totals": {
            "grandRow": False,
            "grandColumn": False,
            "subtotals": False,
        },
    }


def _underlying_export(
    db: Session, cur: Any, content: Dict[str, Any], view: str
) -> Tuple[bytes, Dict[str, str]]:
    sheet = _sheet_spec(content, view)
    if sheet is None:
        raise NotFound("view not found")
    run_content = dict(content)
    run_content["sheets"] = {view: _underlying_sheet(sheet)}
    result = query_exec.run_sheet_as(
        db, cur.user, cur.site.id, run_content, view
    )
    headers, rows = _result_table(result)

    try:
        limit = max(0, int(os.environ.get("CHARTLANE_EXPORT_MAX_ROWS", "100000")))
    except ValueError:
        limit = 100000
    truncated = len(rows) > limit
    if truncated:
        rows = rows[:limit]
    response_headers = {"X-ChartLane-Truncated": "1"} if truncated else {}
    return _csv_bytes(headers, rows), response_headers


def export_view(
    db: Session, cur: Any, workbook_id: int, view: str, fmt: str,
    filters: Optional[str] = None,
) -> ExportResult:
    """Export one current workbook view and record its download usage event.

    The result unpacks as filename, mimetype, and body. Any additional HTTP
    headers are available through its ``headers`` attribute. The database
    transaction is flushed by called services but never committed here.
    """
    if not isinstance(fmt, str) or fmt not in _MIMETYPES:
        raise BadInput(
            "format must be one of: png, pdf, pptx, csv, xlsx, underlying"
        )

    if fmt in _IMAGE_FORMATS:
        needed_capability = "ExportImage"
    elif fmt == "underlying":
        needed_capability = "ViewUnderlyingData"
    else:
        needed_capability = "ExportData"
    workbook = load_item(
        db, cur, KINDS["workbook"], workbook_id, need=needed_capability
    )
    content = get_content(db, cur, KINDS["workbook"], workbook_id)

    kind = _view_kind(content, view)
    if kind is None:
        raise NotFound("view not found")
    if fmt in _DATA_FORMATS and kind != "sheet":
        raise BadInput("CSV and XLSX exports are only available for sheets")
    if fmt == "underlying" and kind != "sheet":
        raise BadInput("underlying-data exports are only available for sheets")

    response_headers: Dict[str, str] = {}
    if fmt == "pptx":
        png = _render_export(
            db, cur, workbook_id, view, "png", scale=2.0, filters=filters
        )
        payload = _pptx_bytes(workbook.name, view, png)
    elif fmt in _IMAGE_FORMATS:
        payload = _render_export(
            db, cur, workbook_id, view, fmt, filters=filters
        )
    elif fmt == "underlying":
        payload, response_headers = _underlying_export(db, cur, content, view)
    else:
        result = query_exec.run_sheet_as(
            db, cur.user, cur.site.id, content, view
        )
        headers, rows = _result_table(result)
        if fmt == "csv":
            payload = _csv_bytes(headers, rows)
        else:
            payload = _xlsx_bytes(view, headers, rows)

    log_event(
        db, cur.site.id, cur.user.id, "download", "workbook", workbook.id,
        {"name": workbook.name, "view": view, "format": fmt},
    )
    return ExportResult(
        _safe_filename(workbook.name, view, fmt),
        _MIMETYPES[fmt], payload, response_headers,
    )


def export_bytes(
    db: Session, cur: Any, workbook_id: int, view: str, fmt: str
) -> Tuple[str, str, bytes]:
    """Return export filename, mimetype, and bytes for jobs and HTTP callers.

    This deliberately reuses ``export_view`` so data exports never acquire a
    render session, while image and PowerPoint exports share the same bounded
    rendering, session revocation, permission, and filename behavior.
    """
    filename, mimetype, payload = export_view(db, cur, workbook_id, view, fmt)
    return filename, mimetype, payload


__all__ = [
    "BadGateway",
    "Busy",
    "ExportResult",
    "RenderUnavailable",
    "export_bytes",
    "export_view",
]
