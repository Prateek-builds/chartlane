# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""User and group administration routes for ChartLane Server."""
from typing import List, Optional

from fastapi import Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import admin

router = make_router()


class CreateUserBody(BaseModel):
    username: str
    displayName: str
    email: Optional[str] = None
    password: str
    siteRole: str


class UpdateUserBody(BaseModel):
    siteRole: Optional[str] = None
    displayName: Optional[str] = None
    email: Optional[str] = None
    active: Optional[bool] = None


class PasswordBody(BaseModel):
    password: str


class GroupBody(BaseModel):
    name: str


class GroupMembersBody(BaseModel):
    userIds: List[int]


@router.get("/users")
def list_users(
    search: str = "",
    role: Optional[str] = None,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.list_users(db, cur.principal, search=search, role=role)


@router.post("/users", status_code=201)
def create_user(
    body: CreateUserBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.create_user(
        db,
        cur.principal,
        username=body.username,
        display_name=body.displayName,
        email=body.email,
        password=body.password,
        site_role=body.siteRole,
    )


@router.patch("/users/{user_id}")
def update_user(
    user_id: int,
    body: UpdateUserBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.update_user(
        db,
        cur.principal,
        user_id,
        body.dict(exclude_unset=True),
    )


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    admin.delete_user(db, cur.principal, user_id)
    return {"ok": True}


@router.post("/users/{user_id}/password")
def reset_password(
    user_id: int,
    body: PasswordBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    admin.reset_password(db, cur.principal, user_id, body.password)
    return {"ok": True}


@router.get("/groups")
def list_groups(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.list_groups(db, cur.principal)


@router.post("/groups", status_code=201)
def create_group(
    body: GroupBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.create_group(db, cur.principal, body.name)


@router.patch("/groups/{group_id}")
def rename_group(
    group_id: int,
    body: GroupBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.rename_group(db, cur.principal, group_id, body.name)


@router.delete("/groups/{group_id}")
def delete_group(
    group_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    admin.delete_group(db, cur.principal, group_id)
    return {"ok": True}


@router.get("/groups/{group_id}/members")
def group_members(
    group_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return admin.group_members(db, cur.principal, group_id)


@router.put("/groups/{group_id}/members")
def set_group_members(
    group_id: int,
    body: GroupMembersBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    admin.set_group_members(db, cur.principal, group_id, body.userIds)
    return {"ok": True}
