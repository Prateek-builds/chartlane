# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Share a view with other users (invitation mail)."""
from typing import List, Optional

from fastapi import Depends, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import share

router = make_router()


class ShareBody(BaseModel):
    view: str
    recipients: List[str]
    message: Optional[str] = None


@router.post("/workbooks/{workbook_id}/share")
def share_workbook_view(
    workbook_id: int,
    body: ShareBody,
    request: Request,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return share.share_view(
        db,
        cur,
        workbook_id,
        body.view,
        body.recipients,
        body.message or "",
        share.public_base_url(str(request.base_url)),
    )
