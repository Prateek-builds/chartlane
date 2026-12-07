# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP endpoint for importing Tableau files into ChartLane workbooks."""

import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, Dict

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Request,
    UploadFile,
)
from sqlalchemy.orm import Session

from chartlane.api.server_deps import get_db
from chartlane.api.server_guard import (
    Caller,
    get_caller as _guard_get_caller,
    require_role,
)
from chartlane.identity import ANONYMOUS
from chartlane.server import security
from chartlane.server.capabilities import PUBLISH_ROLES
from chartlane.server.config import get_settings
from chartlane.server.models import User

from . import convert, package, paths


router = APIRouter()
_UPLOAD_CHUNK_SIZE = 1024 * 1024


def get_caller(
    request: Request, db: Session = Depends(get_db)
) -> Caller:
    """Resolve a caller while retaining standalone legacy/demo behaviour.

    A completely unprovisioned standalone instance has no server accounts to
    authenticate against. Keep its pre-server anonymous behaviour; as soon as
    an account exists, the server guard decides every anonymous or signed-in
    call, including non-development 401 responses and CSRF enforcement.
    """
    has_credentials = bool(
        request.cookies.get(security.COOKIE_NAME)
        or request.headers.get("Authorization")
    )
    if (
        not get_settings().dev
        and not has_credentials
        and db.query(User.id).first() is None
    ):
        return Caller(cur=None, viewer=ANONYMOUS, db=db)
    return _guard_get_caller(request, db)


@router.post("/api/import")
async def import_file(
    file: UploadFile = File(...),
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    """Convert an uploaded Tableau package and return its workbook and report."""
    require_role(caller, PUBLISH_ROLES, "import workbooks")

    # Stream the upload to disk rather than holding the whole package in memory.
    # Closing the NamedTemporaryFile first also allows import_path to reopen it
    # on Windows; TemporaryDirectory removes it after conversion or on error.
    with tempfile.TemporaryDirectory(prefix="chartlane-import-") as temp_dir:
        with tempfile.NamedTemporaryFile(
            dir=temp_dir, prefix="upload-", delete=False
        ) as temp_file:
            shutil.copyfileobj(
                file.file, temp_file, length=_UPLOAD_CHUNK_SIZE
            )
            temp_path = temp_file.name

        if os.path.getsize(temp_path) == 0:
            raise HTTPException(
                status_code=400, detail="The uploaded file is empty."
            )

        filename = file.filename or "upload"
        stem = Path(filename).stem or "import"
        home = Path(os.environ.get("CHARTLANE_HOME") or "~/.chartlane").expanduser()
        out_dir = home / "extracts" / "imported" / stem
        out_dir.mkdir(parents=True, exist_ok=True)

        try:
            result = convert.import_path(
                temp_path, out_dir=str(out_dir), filename=filename
            )
        except (package.PackageError, ValueError) as exc:
            reason = str(exc).strip() or exc.__class__.__name__
            raise HTTPException(
                status_code=400,
                detail="Could not import %s: %s" % (filename, reason),
            ) from exc

    # Never expose conversion-host paths through the HTTP response.
    workbooks = [paths.strip_local_paths(result["workbook"])]
    return {"workbooks": workbooks, "report": result["report"]}
