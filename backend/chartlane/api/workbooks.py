# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException

from chartlane.api.server_guard import (
    Caller,
    deny,
    find_workbook,
    get_caller,
    require_workbook,
)
from chartlane.server import legacy_workbooks
from chartlane.server.errors import Forbidden, ServerError


router = APIRouter()

DEMO_SAMPLE = (
    Path(__file__).resolve().parents[3]
    / "demo"
    / "workbooks"
    / "sample.json"
)


def _workbook_dir() -> Path:
    configured_home = os.environ.get("CHARTLANE_HOME")
    home = (
        Path(configured_home).expanduser()
        if configured_home
        else Path.home() / ".chartlane"
    )
    directory = home / "workbooks"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _validate_name(name: str) -> None:
    valid_characters = all(
        character.isalnum() or character in " ._-"
        for character in name
    )
    if (
        not name
        or name.startswith(".")
        or "/" in name
        or "\\" in name
        or not valid_characters
    ):
        raise HTTPException(status_code=400, detail="Invalid workbook name")


def _workbook_path(name: str) -> Path:
    _validate_name(name)
    directory = _workbook_dir()
    path = directory / (name + ".json")

    try:
        path.resolve().relative_to(directory.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid workbook name")

    return path


def _sheet_count(document: Any) -> int:
    if not isinstance(document, dict):
        return 0
    sheets = document.get("sheets")
    if isinstance(sheets, (list, dict)):
        return len(sheets)
    return 0


def _seed_demo_workbook(directory: Path) -> None:
    destination = directory / "sample.json"
    if not destination.exists() and DEMO_SAMPLE.is_file():
        shutil.copyfile(DEMO_SAMPLE, destination)
    if DEMO_SAMPLE.name == "sample.json":  # also seed the other demo workbooks
        for source in sorted(DEMO_SAMPLE.parent.glob("*.json")):
            if not (directory / source.name).exists():
                shutil.copyfile(source, directory / source.name)


@router.get("/api/workbooks")
def list_workbooks(
    caller: Caller = Depends(get_caller),
) -> List[Dict[str, Any]]:
    if not caller.anonymous:
        return legacy_workbooks.list_workbooks(caller.db, caller.cur)

    directory = _workbook_dir()
    _seed_demo_workbook(directory)

    workbooks = []
    for path in sorted(directory.glob("*.json"), key=lambda item: item.name):
        if not path.is_file():
            continue
        document = json.loads(path.read_text(encoding="utf-8"))
        updated = datetime.fromtimestamp(
            path.stat().st_mtime, tz=timezone.utc
        ).isoformat()
        workbooks.append(
            {
                "name": path.name[:-len(".json")],
                "updated": updated,
                "sheets": _sheet_count(document),
            }
        )
    return workbooks


@router.get("/api/workbooks/{name:path}")
def get_workbook(
    name: str, caller: Caller = Depends(get_caller)
) -> Any:
    if not caller.anonymous:
        workbook = require_workbook(caller, "Read", name=name)
        return legacy_workbooks.get_content(
            caller.db, caller.cur, workbook
        )

    path = _workbook_path(name)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Workbook not found")
    return json.loads(path.read_text(encoding="utf-8"))


@router.put("/api/workbooks/{name:path}")
def put_workbook(
    name: str,
    payload: Dict[str, Any] = Body(...),
    projectId: Optional[int] = None,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    if caller.anonymous:
        path = _workbook_path(name)
        serialized = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
        path.write_text(serialized, encoding="utf-8")
        return payload

    try:
        workbook = find_workbook(caller, name=name)
    except HTTPException as error:
        if error.status_code != 404:
            raise
        workbook = None

    if workbook is not None:
        require_workbook(caller, "Write", wid=workbook.id)
    elif projectId is None:
        raise HTTPException(
            status_code=422,
            detail="projectId is required to save a new workbook",
        )

    denial_project_id = (
        workbook.project_id if workbook is not None else projectId
    )
    try:
        stored = legacy_workbooks.put_content(
            caller.db,
            caller.cur,
            name,
            payload,
            workbook,
            projectId,
        )
    except ServerError as error:
        caller.db.rollback()
        if isinstance(error, Forbidden) and denial_project_id is not None:
            deny(
                caller,
                "project",
                denial_project_id,
                error.detail,
            )
        raise HTTPException(
            status_code=error.status, detail=error.detail
        )

    caller.db.commit()
    return stored


@router.delete("/api/workbooks/{name:path}")
def delete_workbook(
    name: str, caller: Caller = Depends(get_caller)
) -> Dict[str, bool]:
    if not caller.anonymous:
        workbook = require_workbook(caller, "Delete", name=name)
        legacy_workbooks.delete(caller.db, caller.cur, workbook)
        caller.db.commit()
        return {"ok": True}

    path = _workbook_path(name)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Workbook not found")
    path.unlink()
    return {"ok": True}
