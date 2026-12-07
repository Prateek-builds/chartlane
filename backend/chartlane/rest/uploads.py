# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Chunked upload sessions used by workbook and datasource publishing.

Chunk storage is resolved per call from CHARTLANE_UPLOAD_DIR, then
<CHARTLANE_EXTRACT_DIR>/_uploads (the extract volume shared by API replicas),
then $CHARTLANE_HOME/uploads or ~/.chartlane/uploads.
"""
import json
import math
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional, Tuple

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db

from .common import RestError, rest_current, site_guard
from .errors import invalid_attribute


router = APIRouter()

SESSION_ID_RE = re.compile(r"^[0-9a-f]{32}$")
MAX_UPLOAD_BYTES = 1024 * 1024 * 1024
_DEFAULT_EXTENSIONS = {
    "workbook": "chartlane.json",
    "datasource": "chartlane.json",
}
_SAFE_EXTENSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_SAFE_PART_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")


def _uploads_dir() -> Path:
    """Resolve chunk storage at call time, including the shared extract volume."""
    upload_dir = os.environ.get("CHARTLANE_UPLOAD_DIR")
    extract_dir = os.environ.get("CHARTLANE_EXTRACT_DIR")
    if upload_dir:
        directory = Path(upload_dir).expanduser()
    elif extract_dir:
        directory = Path(extract_dir).expanduser() / "_uploads"
    else:
        configured = os.environ.get("CHARTLANE_HOME")
        root = Path(configured).expanduser() if configured else Path.home() / ".chartlane"
        directory = root / "uploads"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _session_not_found() -> RestError:
    return RestError(
        404,
        "404000",
        "Not Found",
        "upload session not found",
    )


def _paths(upload_id: str) -> Tuple[Path, Path]:
    directory = _uploads_dir()
    return directory / (upload_id + ".part"), directory / (upload_id + ".json")


def _remove_files(part_path: Path, metadata_path: Path) -> None:
    for path in (part_path, metadata_path):
        try:
            path.unlink()
        except FileNotFoundError:
            pass


def _owned_session(cur: Current, upload_id: str) -> Tuple[Path, Path]:
    """Return paths only for a session owned by this user and site."""
    if not isinstance(upload_id, str) or not SESSION_ID_RE.fullmatch(upload_id):
        raise _session_not_found()

    part_path, metadata_path = _paths(upload_id)
    if not part_path.is_file():
        raise _session_not_found()

    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, TypeError, ValueError):
        raise _session_not_found() from None

    user_id = getattr(getattr(cur, "user", None), "id", None)
    site_id = getattr(getattr(cur, "site", None), "id", None)
    if not isinstance(metadata, dict) or user_id is None or site_id is None:
        raise _session_not_found()

    if (
        str(metadata.get("userId")) != str(user_id)
        or str(metadata.get("siteId")) != str(site_id)
    ):
        # Do not reveal that another user's or site's session exists.
        raise _session_not_found()

    return part_path, metadata_path


def _created_timestamp(metadata: Any) -> Optional[float]:
    if not isinstance(metadata, dict):
        return None
    value = metadata.get("createdAt")

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            timestamp = float(value)
            return timestamp if math.isfinite(timestamp) else None
        except (TypeError, ValueError, OverflowError):
            return None

    if not isinstance(value, str) or not value.strip():
        return None

    text = value.strip()
    try:
        numeric = float(text)
        return numeric if math.isfinite(numeric) else None
    except ValueError:
        pass

    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None or parsed.utcoffset() is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def cleanup_stale(max_age_hours: float = 24) -> None:
    """Remove expired sessions, including orphaned data or metadata files."""
    hours = float(max_age_hours)
    if not math.isfinite(hours):
        raise ValueError("max_age_hours must be finite")
    cutoff = time.time() - max(0.0, hours) * 3600

    directory = _uploads_dir()
    try:
        entries = list(directory.iterdir())
    except OSError:
        return

    session_ids = {
        entry.stem
        for entry in entries
        if entry.suffix in (".part", ".json")
        and SESSION_ID_RE.fullmatch(entry.stem)
    }

    for upload_id in session_ids:
        part_path = directory / (upload_id + ".part")
        metadata_path = directory / (upload_id + ".json")
        timestamps = []

        try:
            metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
            created = _created_timestamp(metadata)
            if created is not None:
                timestamps.append(created)
        except (OSError, TypeError, ValueError):
            pass

        # Mtimes also permit cleanup of corrupt sidecars and orphaned files.
        for path in (part_path, metadata_path):
            try:
                timestamps.append(path.stat().st_mtime)
            except OSError:
                pass

        if timestamps and min(timestamps) < cutoff:
            try:
                _remove_files(part_path, metadata_path)
            except OSError:
                # Cleanup must not prevent a new upload session from starting.
                pass


@router.post("/sites/{site_id}/fileUploads", status_code=201)
def initiate_file_upload(
    site_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create an empty upload session owned by the token's user and site."""
    site_guard(cur, site_id)
    cleanup_stale()

    while True:
        upload_id = uuid.uuid4().hex
        part_path, metadata_path = _paths(upload_id)
        if not part_path.exists() and not metadata_path.exists():
            break

    part_path.write_bytes(b"")
    metadata = {
        "userId": cur.user.id,
        "siteId": cur.site.id,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    try:
        metadata_path.write_text(
            json.dumps(metadata, separators=(",", ":")),
            encoding="utf-8",
        )
    except (OSError, TypeError, ValueError):
        _remove_files(part_path, metadata_path)
        raise

    return {
        "fileUpload": {
            "uploadSessionId": upload_id,
            "fileSize": "0",
        }
    }


@router.put("/sites/{site_id}/fileUploads/{upload_id}")
async def append_file_upload(
    site_id: str,
    upload_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Append the tableau_file part of a multipart/mixed request."""
    site_guard(cur, site_id)
    part_path, _ = _owned_session(cur, upload_id)

    # Imported lazily because publish.py uses multipart_for_publish below.
    from .publish import _multipart_parts, _part_bytes, _read_body

    body = await _read_body(request)
    parts = _multipart_parts(request.headers.get("content-type", ""), body)
    if "request_payload" not in parts or "tableau_file" not in parts:
        raise RestError(
            400,
            "400000",
            "Bad Request",
            "The multipart body must contain request_payload and tableau_file parts",
        )

    chunk = _part_bytes(parts["tableau_file"])
    try:
        current_size = part_path.stat().st_size
    except OSError:
        raise _session_not_found() from None

    total = current_size + len(chunk)
    if total > MAX_UPLOAD_BYTES:
        raise RestError(
            413,
            "413000",
            "Request too large",
            "The upload session exceeds the 1 GB size limit.",
        )

    try:
        with part_path.open("ab") as stream:
            stream.write(chunk)
        total = part_path.stat().st_size
    except FileNotFoundError:
        raise _session_not_found() from None

    return {
        "fileUpload": {
            "uploadSessionId": upload_id,
            "fileSize": str(total),
        }
    }


@router.delete("/sites/{site_id}/fileUploads/{upload_id}", status_code=204)
def delete_file_upload(
    site_id: str,
    upload_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Discard both the uploaded bytes and the session metadata."""
    site_guard(cur, site_id)
    part_path, metadata_path = _owned_session(cur, upload_id)
    _remove_files(part_path, metadata_path)
    return Response(status_code=204)


def _json_payload(payload_body: bytes) -> bytes:
    """Keep JSON unchanged, tolerating an XML payload from older callers."""
    if payload_body.lstrip().startswith(b"<"):
        from .xml import from_tsrequest

        converted = from_tsrequest(payload_body.decode("utf-8"))
        return json.dumps(converted, separators=(",", ":")).encode("utf-8")
    return payload_body


def multipart_for_publish(
    cur: Current,
    upload_id: str,
    payload_body: bytes,
    kind: str,
    file_part_name: str,
    file_type: Optional[str],
) -> Tuple[str, bytes]:
    """Build and consume a synthetic multipart request for the publish flow."""
    part_path, metadata_path = _owned_session(cur, upload_id)
    try:
        file_bytes = part_path.read_bytes()
    except OSError:
        _remove_files(part_path, metadata_path)
        raise _session_not_found() from None

    # A session is single-use even when subsequent publication validation fails.
    _remove_files(part_path, metadata_path)

    extension = str(file_type or _DEFAULT_EXTENSIONS.get(kind, "chartlane.json")).strip()
    if not _SAFE_EXTENSION_RE.fullmatch(extension):
        attribute = {
            "workbook": "workbookType",
            "datasource": "datasourceType",
        }.get(kind, "fileType")
        raise invalid_attribute(attribute, "must be a valid file extension")

    if not isinstance(file_part_name, str) or not _SAFE_PART_NAME_RE.fullmatch(
        file_part_name
    ):
        raise invalid_attribute("filePartName", "contains invalid characters")

    payload_body = _json_payload(payload_body)
    filename = "upload." + extension

    # Match the disposition form accepted by the regular publish request path.
    # In particular, do not prefix it with "form-data;": the shared multipart
    # parser recognizes the name parameter directly from Content-Disposition.
    while True:
        boundary = uuid.uuid4().hex
        marker = ("--" + boundary).encode("ascii")
        if marker not in payload_body and marker not in file_bytes:
            break

    payload_header = (
        "--%s\r\n"
        'Content-Disposition: name="request_payload"\r\n'
        "Content-Type: application/json\r\n\r\n" % boundary
    ).encode("ascii")
    file_header = (
        "--%s\r\n"
        'Content-Disposition: name="%s"; filename="%s"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
        % (boundary, file_part_name, filename)
    ).encode("ascii")
    closing = ("\r\n--%s--\r\n" % boundary).encode("ascii")

    body = b"".join(
        (payload_header, payload_body, b"\r\n", file_header, file_bytes, closing)
    )
    return "multipart/mixed; boundary=%s" % boundary, body
