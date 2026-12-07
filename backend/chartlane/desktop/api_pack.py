# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Routes for saving workbooks with their local extracts packaged inside."""

import tempfile
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from chartlane.desktop.extract_pack import collect_extracts
from chartlane.desktop.files import FileFormatError, save_workbook
from chartlane.desktop.state import get_state


router = APIRouter()


class SavePackagedWorkbookRequest(BaseModel):
    path: str
    workbook: Dict[str, Any]


@router.post("/workbook/save-packaged")
def save_packaged_workbook(
    body: SavePackagedWorkbookRequest,
) -> Dict[str, Any]:
    if Path(body.path).suffix.lower() != ".chartlanex":
        raise HTTPException(
            status_code=400, detail="workbook path must end in .chartlanex"
        )

    state = get_state()
    try:
        with tempfile.TemporaryDirectory(prefix="chartlane-workbook-pack-") as tmp_dir:
            extracts = collect_extracts(body.workbook, tmp_dir)
            saved_path = save_workbook(body.path, body.workbook, extracts)

        # The registry manifest is package metadata, not a data-source extract.
        extract_count = sum(
            1 for name in extracts if name != "datasources.json"
        )
        size = Path(saved_path).stat().st_size
    except FileFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (OSError, ValueError):
        raise HTTPException(
            status_code=400, detail="packaged workbook could not be saved"
        ) from None

    state.recents.add(saved_path)
    return {
        "path": saved_path,
        "extractCount": extract_count,
        "bytes": size,
    }
