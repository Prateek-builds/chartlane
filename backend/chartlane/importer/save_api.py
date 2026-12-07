# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Preview or save a Tableau import through the server content API."""

import json
import shutil
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import Depends, File, Form, UploadFile
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.importer import convert, fieldmap, package, server_register
from chartlane.server import access, content_publish, models
from chartlane.server.capabilities import can_publish
from chartlane.server.content_common import KINDS, detail
from chartlane.server.errors import BadInput, Forbidden, NotFound
from chartlane.server.models import DataSource


router = make_router()

_CHUNK_SIZE = 1024 * 1024
_FILE_KINDS = {
    ".twb": "workbook",
    ".twbx": "workbook",
    ".tds": "datasource",
    ".tdsx": "datasource",
}


def _truthy(value: Optional[str]) -> bool:
    return (value or "").strip().lower() in ("1", "true")


def _convert_upload(
    file: UploadFile,
    filename: str,
    out_dir: str,
    rebind: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Stream the upload to disk and convert it into the supplied directory."""
    with tempfile.TemporaryDirectory(prefix="chartlane-import-upload-") as upload_dir:
        with tempfile.NamedTemporaryFile(
            dir=upload_dir, prefix="upload-", delete=False
        ) as target:
            shutil.copyfileobj(file.file, target, length=_CHUNK_SIZE)
            path = target.name

        try:
            return convert.import_path(
                path, out_dir=out_dir, filename=filename, rebind=rebind
            )
        except (package.PackageError, ValueError) as exc:
            message = str(exc).strip() or exc.__class__.__name__
            raise BadInput(message) from exc


def _add_registration_entries(
    report: Dict[str, Any], extra: List[dict]
) -> None:
    entries = report.setdefault("entries", [])
    counts = report.setdefault("counts", {})
    for entry in extra:
        entries.append(entry)
        status = entry.get("status") or "amber"
        counts[status] = counts.get(status, 0) + 1
    if extra and report.get("status") == "green":
        report["status"] = "amber"


def _unmovable_reason(report: Dict[str, Any]) -> str:
    for entry in report.get("entries", []):
        if entry.get("status") in ("red", "amber"):
            message = entry.get("message")
            if message:
                return str(message)
    return "no reason was reported"


def _parse_field_map(raw: Optional[str]) -> Optional[Dict[str, str]]:
    if raw is None:
        return None
    try:
        mapping = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise BadInput("fieldMap must be a JSON object") from exc
    if not isinstance(mapping, dict):
        raise BadInput("fieldMap must be a JSON object")
    return mapping


def _revision_content(revision: Any) -> Any:
    """Read revision content, including revisions stored as JSON text."""
    if revision is None or isinstance(revision, (int, float, str)):
        return None
    if isinstance(revision, dict):
        value = revision.get("content")
        if value is None and ("importer" in revision or "datasource" in revision):
            value = revision
    else:
        value = None
        for attribute in ("content", "data", "content_json"):
            value = getattr(revision, attribute, None)
            if value is not None:
                break
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return None
    return value


def _revision_models() -> List[Any]:
    """Find the revision model without assuming one particular model name."""
    found: List[Any] = []
    names = list(("Revision", "ContentRevision", "ItemRevision", "DataSourceRevision"))
    names.extend(
        name for name in dir(models)
        if "revision" in name.lower() and name not in names
    )
    for name in names:
        model = getattr(models, name, None)
        if (
            isinstance(model, type)
            and hasattr(model, "__tablename__")
            and model not in found
        ):
            found.append(model)
    return found


def _current_revision_content(db: Session, item: DataSource) -> Any:
    """Load the content addressed by the item's current revision number."""
    current = getattr(item, "current_revision", None)
    direct = _revision_content(current)
    if direct is not None:
        return direct

    revisions = [
        revision
        for revision in list(getattr(item, "revisions", []) or [])
        if _revision_content(revision) is not None
    ]
    if not revisions:
        for model in _revision_models():
            id_column = None
            for attribute in ("item_id", "datasource_id", "target_id"):
                id_column = getattr(model, attribute, None)
                if id_column is not None:
                    break
            if id_column is None:
                continue

            query = db.query(model).filter(id_column == item.id)
            kind_column = None
            for attribute in ("kind", "item_kind", "item_type", "content_kind"):
                kind_column = getattr(model, attribute, None)
                if kind_column is not None:
                    break
            if kind_column is not None:
                revisions = list(
                    query.filter(
                        kind_column.in_(("datasource", "datasources", "DataSource"))
                    ).all()
                )
                if not revisions:
                    revisions = list(query.all())
            else:
                revisions = list(query.all())
            revisions = [
                revision for revision in revisions
                if _revision_content(revision) is not None
            ]
            if revisions:
                break

    if not revisions:
        return None

    # Generic revision tables can reuse an item id between workbooks and data
    # sources. Prefer the data-source-shaped rows when no kind filter matched.
    shaped = []
    for revision in revisions:
        content = _revision_content(revision)
        if (
            isinstance(content, dict)
            and "datasource" in content
            and "importer" in content
        ):
            shaped.append(revision)
    if shaped:
        revisions = shaped

    for revision in revisions:
        for attribute in ("number", "revision", "revision_number", "version", "id"):
            value = getattr(revision, attribute, None)
            if current is not None and value is not None and str(value) == str(current):
                return _revision_content(revision)
    if len(revisions) == 1:
        return _revision_content(revisions[0])
    return None


def _load_rebind_target(
    db: Session, cur: Current, raw_id: str
) -> Tuple[Dict[str, Any], Optional[List[str]]]:
    """Resolve an accessible published source and its importer column names."""
    try:
        datasource_id = int(raw_id)
    except (TypeError, ValueError) as exc:
        raise BadInput("datasourceId must be an integer") from exc

    item = (
        db.query(DataSource)
        .filter(
            DataSource.id == datasource_id,
            DataSource.site_id == cur.site.id,
        )
        .first()
    )
    if item is None:
        raise NotFound("published data source not found")

    granted = access.capabilities(
        db, cur.principal, "datasource", item
    ) or ()
    if "Connect" not in granted and "Read" not in granted:
        raise Forbidden("cannot connect to this data source")

    columns: Optional[List[str]] = None
    content = _current_revision_content(db, item)
    if isinstance(content, dict):
        importer = content.get("importer")
        if isinstance(importer, dict):
            fields = importer.get("fields")
            if isinstance(fields, dict):
                columns = list(fields.keys())

    return {"id": item.id, "name": item.name}, columns


@router.post("/workbooks/import")
def import_file(
    file: UploadFile = File(...),
    projectId: int = Form(...),
    commit: str = Form(""),
    overwrite: str = Form(""),
    name: Optional[str] = Form(None),
    datasourceId: Optional[str] = Form(None),
    fieldMap: Optional[str] = Form(None),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Import a workbook or data source, optionally publishing it."""
    if not can_publish(cur.principal.site_role):
        raise Forbidden("cannot publish here")

    filename = file.filename or "upload"
    extension = Path(filename).suffix.lower()
    kind = _FILE_KINDS.get(extension)
    if kind is None:
        raise BadInput(
            "unsupported file type %r; expected .twb, .twbx, .tds or .tdsx"
            % (extension or Path(filename).name)
        )

    item_name = name or Path(filename).stem or "import"
    mapping = _parse_field_map(fieldMap)
    rebind: Optional[Dict[str, Any]] = None
    columns: Optional[List[str]] = None
    if datasourceId is not None:
        rebind, columns = _load_rebind_target(db, cur, datasourceId)

    # Extracts produced by conversion must remain available until registration
    # has copied them into ChartLane's extract store.
    with tempfile.TemporaryDirectory(prefix="chartlane-import-out-") as out_dir:
        result = _convert_upload(file, filename, out_dir, rebind)
        workbook = result["workbook"]
        report = result["report"]

        if mapping is not None:
            fieldmap.apply_field_map(workbook, mapping)
        if columns is not None:
            unknown = fieldmap.unknown_fields(workbook, columns)
            _add_registration_entries(report, unknown)

        if not _truthy(commit):
            if kind == "workbook":
                return {
                    "saved": False,
                    "workbookName": item_name,
                    "report": report,
                }
            return {
                "saved": False,
                "datasourceName": item_name,
                "report": report,
            }

        overwrite_flag = _truthy(overwrite)
        if kind == "workbook":
            extra = server_register.register_imported(
                db, cur, workbook, projectId, item_name
            )
            _add_registration_entries(report, extra)
            item, _ = content_publish.publish(
                db,
                cur,
                KINDS["workbook"],
                {
                    "name": item_name,
                    "projectId": projectId,
                    "content": workbook,
                    "overwrite": overwrite_flag,
                    "comment": "imported from Tableau",
                },
            )
            return {
                "saved": True,
                "workbook": detail(db, cur, KINDS["workbook"], item),
                "report": report,
            }

        try:
            imported_datasource = dict(
                workbook["datasources"][0], calcs=workbook["calcs"]
            )
        except (KeyError, IndexError, TypeError):
            content = None
        else:
            content = server_register.datasource_publish_content(
                imported_datasource
            )
        if content is None:
            raise BadInput(
                "this data source cannot be moved: "
                + _unmovable_reason(report)
            )

        item, _ = content_publish.publish(
            db,
            cur,
            KINDS["datasource"],
            {
                "name": item_name,
                "projectId": projectId,
                "content": content,
                "connectionType": content["datasource"]["kind"],
                "overwrite": overwrite_flag,
                "comment": "imported from Tableau",
            },
        )
        return {
            "saved": True,
            "datasource": detail(db, cur, KINDS["datasource"], item),
            "report": report,
        }
