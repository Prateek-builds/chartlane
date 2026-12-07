# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Server status page data (administrators)."""
from fastapi import Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import status

router = make_router()


@router.get("/admin/status")
def server_status(cur: Current = Depends(current), db: Session = Depends(get_db)):
    return status.server_status(db, cur)
