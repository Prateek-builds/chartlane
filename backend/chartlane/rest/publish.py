# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Multipart workbook and data-source publishing for the REST API."""
import email.utils
import json
from contextlib import contextmanager
from email import policy
from email.parser import BytesParser
from typing import Any, Dict, Iterator, List, Optional, Tuple

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import content_publish, models
from chartlane.server.content_common import KINDS
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound, TooLarge

from . import common as _common
from .common import RestError, rest_current, site_guard
from .datasources import _serialize_datasource
from .workbooks_views import _ordered_views, _workbook_body

try:
    from . import errors as _rest_errors
except ImportError:
    _rest_errors = None

try:
    from .xml import from_tsrequest as _shared_from_tsrequest
except ImportError:
    _shared_from_tsrequest = None


router = APIRouter()

MAX_BODY_BYTES = 200 * 1024 * 1024
_REPORT_STATUSES = ("green", "amber", "red")


def _bad_request(detail: str) -> RestError:
    return RestError(400, "400000", "Bad Request", detail)


def _too_large() -> RestError:
    return RestError(
        413,
        "413000",
        "Request Too Large",
        "The request body exceeds the 200 MB limit",
    )


def _missing_attribute(name: str) -> RestError:
    if _rest_errors is not None:
        return _rest_errors.missing_attribute(name)
    return RestError(
        400,
        "400002",
        "Missing attribute",
        "The required attribute '%s' is missing" % name,
    )


def _invalid_attribute(name: str, why: str) -> RestError:
    if _rest_errors is not None:
        return _rest_errors.invalid_attribute(name, why)
    return RestError(
        400,
        "400003",
        "Invalid attribute value",
        "%s: %s" % (name, why),
    )


def _error_detail(exc: Exception, fallback: str) -> str:
    detail = getattr(exc, "detail", None)
    if detail:
        return str(detail)
    text = str(exc)
    return text or fallback


@contextmanager
def _translate(kind: str) -> Iterator[None]:
    """Use the shared service-error translation, with a standalone fallback."""
    if _rest_errors is not None:
        with _rest_errors.translate(kind):
            yield
        return

    try:
        yield
    except Conflict as exc:
        if kind == "workbook":
            code, label = "409006", "Workbook"
        else:
            code, label = "409007", "Data source"
        raise RestError(
            409,
            code,
            "Conflict",
            _error_detail(exc, "%s already exists" % label),
        ) from None
    except NotFound as exc:
        if kind == "workbook":
            code, label = "404006", "Workbook"
        else:
            code, label = "404008", "Data source"
        raise RestError(
            404,
            code,
            "Not Found",
            _error_detail(exc, "%s not found" % label),
        ) from None
    except Forbidden as exc:
        raise RestError(
            403,
            "403004",
            "Forbidden",
            _error_detail(exc, "Publishing this content is not allowed"),
        ) from None
    except TooLarge as exc:
        raise RestError(
            413,
            "413000",
            "Request Too Large",
            _error_detail(exc, "The published content is too large"),
        ) from None
    except BadInput as exc:
        raise RestError(
            400,
            "400000",
            "Bad Request",
            _error_detail(exc, "The publish request is invalid"),
        ) from None


def as_list(value: Any) -> List[Any]:
    """Normalise XML/JSON singleton values using the shared helper when present."""
    helper = getattr(_common, "as_list", None)
    if callable(helper):
        return helper(value)
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return [value]


def as_bool(value: Any, default: bool = False) -> bool:
    """Normalise Tableau boolean values using the shared helper when present."""
    helper = getattr(_common, "as_bool", None)
    if callable(helper):
        return helper(value, default=default)

    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in ("true", "1"):
            return True
        if normalized in ("false", "0"):
            return False
        return default
    if value == 1:
        return True
    if value == 0:
        return False
    return default


def _xml_local_name(name: str) -> str:
    if "}" in name:
        return name.rsplit("}", 1)[1]
    if ":" in name:
        return name.rsplit(":", 1)[1]
    return name


def _xml_element_value(element: Any) -> Any:
    attributes = {
        _xml_local_name(key): value
        for key, value in element.attrib.items()
    }
    children = [
        child for child in element
        if isinstance(child.tag, str)
    ]

    if not attributes and not children:
        return (element.text or "").strip()

    result: Dict[str, Any] = dict(attributes)
    for child in children:
        key = _xml_local_name(child.tag)
        value = _xml_element_value(child)
        if key not in result:
            result[key] = value
        elif isinstance(result[key], list):
            result[key].append(value)
        else:
            result[key] = [result[key], value]
    return result


def from_tsrequest(text: str) -> Dict[str, Any]:
    """Convert a tsRequest payload, securely parsing XML if xml.py is unavailable."""
    if _shared_from_tsrequest is not None:
        return _shared_from_tsrequest(text)

    from lxml import etree

    parser = etree.XMLParser(
        resolve_entities=False,
        no_network=True,
        load_dtd=False,
        dtd_validation=False,
        huge_tree=False,
    )
    root = etree.fromstring(text.encode("utf-8"), parser)
    if root.getroottree().docinfo.doctype:
        raise ValueError("DTD declarations are not allowed")

    payload: Dict[str, Any] = {}
    for child in root:
        if not isinstance(child.tag, str):
            continue
        key = _xml_local_name(child.tag)
        value = _xml_element_value(child)
        if key not in payload:
            payload[key] = value
        elif isinstance(payload[key], list):
            payload[key].append(value)
        else:
            payload[key] = [payload[key], value]
    return payload


async def _read_body(request: Request) -> bytes:
    """Read at most 200 MB, including when the request uses chunked encoding."""
    content_length = request.headers.get("Content-Length")
    if content_length:
        try:
            declared_length = int(content_length)
        except (TypeError, ValueError):
            declared_length = 0
        if declared_length > MAX_BODY_BYTES:
            raise _too_large()

    body = bytearray()
    async for chunk in request.stream():
        if not chunk:
            continue
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise _too_large()
        body.extend(chunk)
    return bytes(body)


def _header_value(value: Any) -> Any:
    if isinstance(value, tuple):
        return email.utils.collapse_rfc2231_value(value)
    return value


def _multipart_parts(content_type: str, body: bytes) -> Dict[str, Any]:
    """Parse multipart/mixed without decoding the file part as text."""
    if not content_type or "\r" in content_type or "\n" in content_type:
        raise _bad_request("A multipart/mixed request body is required")

    try:
        headers = (
            "Content-Type: %s\r\nMIME-Version: 1.0\r\n\r\n" % content_type
        ).encode("latin-1")
        message = BytesParser(policy=policy.default).parsebytes(headers + body)
    except (UnicodeError, ValueError, TypeError):
        raise _bad_request("Invalid multipart request headers") from None
    except Exception:
        raise _bad_request("Could not parse the multipart request body") from None

    if (
        message.get_content_type().lower() != "multipart/mixed"
        or not message.is_multipart()
    ):
        raise _bad_request("A multipart/mixed request body is required")

    parts: Dict[str, Any] = {}
    try:
        message_parts = list(message.iter_parts())
    except Exception:
        raise _bad_request("Could not parse the multipart request body") from None

    for part in message_parts:
        name = _header_value(
            part.get_param("name", header="content-disposition")
        )
        if name is None:
            continue
        name = str(name)
        if not name:
            continue
        if name in parts:
            raise _invalid_attribute(
                name,
                "The multipart request contains this part more than once",
            )
        parts[name] = part

    return parts


def _part_bytes(part: Any) -> bytes:
    try:
        payload = part.get_payload(decode=True)
    except Exception:
        raise _bad_request("Could not decode a multipart request part") from None

    if payload is None:
        return b""
    if isinstance(payload, bytes):
        return payload
    if isinstance(payload, bytearray):
        return bytes(payload)
    if isinstance(payload, str):
        return payload.encode("utf-8")
    raise _bad_request("Could not decode a multipart request part")


def _parse_request_payload(part: Any) -> Dict[str, Any]:
    raw = _part_bytes(part)
    content_type = part.get_content_type().lower()

    if content_type == "application/json" or content_type.endswith("+json"):
        try:
            payload = json.loads(raw)
        except (UnicodeError, ValueError, TypeError):
            raise _bad_request(
                "The request_payload part is not valid JSON"
            ) from None
    elif (
        content_type in ("text/xml", "application/xml", "text/plain")
        or content_type.endswith("+xml")
    ):
        charset = part.get_content_charset() or "utf-8"
        if charset.lower().replace("_", "-") in ("utf-8", "utf8"):
            charset = "utf-8-sig"
        try:
            text = raw.decode(charset)
        except (LookupError, UnicodeError):
            raise _bad_request(
                "The request_payload part is not valid XML"
            ) from None
        try:
            payload = from_tsrequest(text)
        except RestError:
            raise
        except Exception:
            raise _bad_request(
                "The request_payload part is not valid XML"
            ) from None
    else:
        raise _invalid_attribute(
            "request_payload",
            "The part content type must be XML or JSON",
        )

    if not isinstance(payload, dict):
        raise _bad_request("The request_payload part must contain an object")
    return payload


def _resource_payload(payload: Dict[str, Any], kind: str) -> Dict[str, Any]:
    if kind not in payload:
        raise _missing_attribute(kind)

    resource = payload.get(kind)
    if isinstance(resource, list):
        entries = as_list(resource)
        if len(entries) != 1:
            raise _invalid_attribute(
                kind,
                "Exactly one resource must be supplied",
            )
        resource = entries[0]

    if not isinstance(resource, dict):
        raise _invalid_attribute(kind, "The resource must be an object")
    return resource


def _overwrite(value: Optional[str]) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized not in ("true", "false", "1", "0"):
            raise _invalid_attribute(
                "overwrite",
                "Expected true, false, 1, or 0",
            )
        return as_bool(normalized, default=False)
    return as_bool(value, default=False)


def _project_id(resource: Dict[str, Any]) -> int:
    raw_project = resource.get("project")
    raw_id: Any = None

    if raw_project is not None and not isinstance(raw_project, dict):
        raise _invalid_attribute("project", "The project must be an object")
    if isinstance(raw_project, dict):
        raw_id = raw_project.get("id")
    if raw_id is None:
        raw_id = resource.get("projectId")
    if raw_id is None:
        raise _missing_attribute("projectId")

    if isinstance(raw_id, bool):
        raise _invalid_attribute("projectId", "Expected a project id")
    try:
        project_id = int(str(raw_id).strip())
    except (TypeError, ValueError):
        raise _invalid_attribute(
            "projectId",
            "Expected a numeric project id",
        ) from None
    if project_id < 1:
        raise _invalid_attribute(
            "projectId",
            "Expected a positive project id",
        )
    return project_id


def _tags(resource: Dict[str, Any]) -> List[str]:
    raw_tags = resource.get("tags")
    if isinstance(raw_tags, dict):
        raw_entries = raw_tags.get("tag")
    else:
        raw_entries = raw_tags

    if raw_entries is None:
        entries: List[Any] = []
    elif isinstance(raw_entries, (dict, list)):
        entries = list(as_list(raw_entries))
    else:
        entries = [raw_entries]

    labels: List[str] = []
    for entry in entries:
        if isinstance(entry, dict):
            label = entry.get("label")
        else:
            label = entry
        if not isinstance(label, str):
            raise _invalid_attribute(
                "tags",
                "Each tag must have a string label",
            )
        labels.append(label)
    return labels


def _optional_text(resource: Dict[str, Any], key: str) -> Optional[str]:
    if key not in resource:
        return None
    value = resource.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise _invalid_attribute(key, "Expected a string value")
    return value


def _publish_body(
    resource: Dict[str, Any],
    kind: str,
    overwrite: bool,
) -> Dict[str, Any]:
    if "name" not in resource:
        raise _missing_attribute("name")
    name = resource.get("name")
    if not isinstance(name, str) or not name.strip():
        raise _invalid_attribute("name", "Expected a non-empty name")

    body: Dict[str, Any] = {
        "projectId": _project_id(resource),
        "name": name,
        "overwrite": overwrite,
    }

    if "tags" in resource:
        body["tags"] = _tags(resource)

    description = _optional_text(resource, "description")
    if description is not None:
        body["description"] = description

    if kind == "datasource":
        connection_type = _optional_text(resource, "connectionType")
        if connection_type is not None:
            body["connectionType"] = connection_type

    return body


def _json_content(data: bytes, part_name: str) -> Dict[str, Any]:
    try:
        content = json.loads(data)
    except (UnicodeError, ValueError, TypeError):
        raise _invalid_attribute(
            part_name,
            "The file is not valid ChartLane JSON",
        ) from None
    if not isinstance(content, dict):
        raise _invalid_attribute(
            part_name,
            "ChartLane content must be a JSON object",
        )
    return content


def _report_counts(entries: List[Any]) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        status = entry.get("status")
        if isinstance(status, str) and status:
            counts[status] = counts.get(status, 0) + 1
    return counts


def _overall_status(entries: List[Any], counts: Dict[str, Any]) -> str:
    for status in ("red", "amber"):
        if counts.get(status):
            return status
        for entry in entries:
            if isinstance(entry, dict) and entry.get("status") == status:
                return status
    return "green"


def _import_report(report: Any) -> Dict[str, Any]:
    if not isinstance(report, dict):
        return {"status": "green", "counts": {}}

    raw_entries = report.get("entries")
    entries = raw_entries if isinstance(raw_entries, list) else []

    raw_counts = report.get("counts")
    if isinstance(raw_counts, dict):
        counts: Dict[str, Any] = dict(raw_counts)
    else:
        counts = _report_counts(entries)

    status = report.get("status")
    if status not in _REPORT_STATUSES:
        status = _overall_status(entries, counts)

    return {"status": status, "counts": counts}


def _datasource_content(
    imported_workbook: Dict[str, Any],
    fallback_name: str,
    part_name: str,
) -> Dict[str, Any]:
    raw_sources = imported_workbook.get("datasources")
    if isinstance(raw_sources, (dict, list)):
        sources = [
            entry for entry in as_list(raw_sources)
            if isinstance(entry, dict)
        ]
    else:
        sources = []
    if not sources:
        raise _invalid_attribute(
            part_name,
            "The imported file does not contain a data source",
        )

    source = sources[0]
    raw_calcs = imported_workbook.get("calcs")
    if raw_calcs is None:
        raw_calcs = source.get("calcs")
    if isinstance(raw_calcs, (dict, list)):
        calcs = list(as_list(raw_calcs))
    else:
        calcs = []

    result = dict(source)           # keep everything the importer found (initialSql, extract, groups ...)
    result.update({
        "name": (
            source.get("name")
            or imported_workbook.get("name")
            or fallback_name
        ),
        "connection": source.get("connection") or {},
        "relation": source.get("relation") or {},
        "fields": source.get("fields") or {},
        "calcs": calcs,
    })
    return result


def _convert_file(
    data: bytes,
    filename: str,
    kind: str,
    part_name: str,
    requested_name: str,
) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    lowered = filename.lower()
    if lowered.endswith(".json"):
        return _json_content(data, part_name), None

    if kind == "workbook":
        supported = lowered.endswith(".twb") or lowered.endswith(".twbx")
        expected = ".twb, .twbx, .json, or .chartlane.json"
    else:
        supported = lowered.endswith(".tds") or lowered.endswith(".tdsx")
        expected = ".tds, .tdsx, .json, or .chartlane.json"

    if not supported:
        raise _invalid_attribute(
            "filename",
            "Expected a file with extension %s" % expected,
        )

    try:
        from chartlane.importer.convert import import_bytes

        imported = import_bytes(data, filename)
    except Exception:
        raise _invalid_attribute(
            part_name,
            "The file could not be imported",
        ) from None

    if not isinstance(imported, dict):
        raise _invalid_attribute(part_name, "The import returned no content")
    imported_workbook = imported.get("workbook")
    if not isinstance(imported_workbook, dict):
        raise _invalid_attribute(part_name, "The import returned no workbook")

    report = _import_report(imported.get("report"))
    if kind == "workbook":
        return imported_workbook, report

    content = _datasource_content(
        imported_workbook,
        requested_name,
        part_name,
    )
    return content, report


def _response_resource(
    db: Session,
    kind: str,
    item: Any,
    content: Dict[str, Any],
) -> Dict[str, Any]:
    project = db.get(models.Project, item.project_id)
    if kind == "workbook":
        views = _ordered_views(db, item.id)
        return _workbook_body(item, project, views)
    return _serialize_datasource(item, project, content)


async def _publish(
    request: Request,
    response: Response,
    site_id: str,
    kind: str,
    file_part_name: str,
    overwrite_value: Optional[str],
    cur: Current,
    db: Session,
) -> Dict[str, Any]:
    site_guard(cur, site_id)

    body_bytes = await _read_body(request)
    content_type = request.headers.get("Content-Type", "")
    upload_id = request.query_params.get("uploadSessionId")
    if upload_id:  # chunked upload: the file was sent earlier through /fileUploads
        from . import uploads

        content_type, body_bytes = uploads.multipart_for_publish(
            cur,
            upload_id,
            body_bytes,
            kind,
            file_part_name,
            request.query_params.get("workbookType")
            or request.query_params.get("datasourceType"),
        )
    parts = _multipart_parts(content_type, body_bytes)

    payload_part = parts.get("request_payload")
    if payload_part is None:
        raise _missing_attribute("request_payload")
    file_part = parts.get(file_part_name)
    if file_part is None:
        raise _missing_attribute(file_part_name)

    filename = _header_value(file_part.get_filename())
    if filename is None or not str(filename).strip():
        raise _missing_attribute("filename")
    filename = str(filename)

    payload = _parse_request_payload(payload_part)
    resource = _resource_payload(payload, kind)
    publish_body = _publish_body(
        resource,
        kind,
        _overwrite(overwrite_value),
    )

    content, import_report = _convert_file(
        _part_bytes(file_part),
        filename,
        kind,
        file_part_name,
        publish_body["name"],
    )
    publish_body["content"] = content
    if import_report is not None:
        from chartlane.importer import server_register  # imported Tableau file: make its data sources real (published) so it runs
        if kind == "workbook":
            extra = server_register.register_imported(db, cur, content, publish_body["projectId"], publish_body["name"])
            for entry in extra:
                import_report["counts"][entry["status"]] = import_report["counts"].get(entry["status"], 0) + 1
            if extra and import_report.get("status") == "green":
                import_report["status"] = "amber"
        else:
            engine_content = server_register.datasource_publish_content(content)
            if engine_content is not None:
                engine_content.setdefault("name", content.get("name"))
                publish_body["content"] = engine_content

    with _translate(kind):
        item, created = content_publish.publish(
            db,
            cur,
            KINDS[kind],
            publish_body,
        )

    answer: Dict[str, Any] = {
        kind: _response_resource(db, kind, item, content)
    }
    if import_report is not None:
        answer["importReport"] = import_report

    response.status_code = 201 if created else 200
    return answer


@router.post("/sites/{site_id}/workbooks")
async def publish_workbook(
    site_id: str,
    request: Request,
    response: Response,
    overwrite: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Publish a ChartLane JSON workbook or import and publish a TWB/TWBX."""
    return await _publish(
        request,
        response,
        site_id,
        "workbook",
        "tableau_workbook",
        overwrite,
        cur,
        db,
    )


@router.post("/sites/{site_id}/datasources")
async def publish_datasource(
    site_id: str,
    request: Request,
    response: Response,
    overwrite: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Publish ChartLane JSON data-source content or import a TDS/TDSX."""
    return await _publish(
        request,
        response,
        site_id,
        "datasource",
        "tableau_datasource",
        overwrite,
        cur,
        db,
    )
