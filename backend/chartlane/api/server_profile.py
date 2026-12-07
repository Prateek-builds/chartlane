# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""My Account routes."""
from typing import Any, Dict

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import profile

router = make_router()


@router.get("/auth/profile")
def get_profile(cur: Current = Depends(current)):
    return profile.profile(cur.user)


@router.patch("/auth/profile")
def patch_profile(
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return profile.update_profile(db, cur, body)


@router.post("/auth/password")
def change_password(
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return profile.change_password(db, cur, body)
