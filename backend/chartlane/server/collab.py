# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Custom views and comments for published workbooks."""
from typing import Any, Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from . import access
from .capabilities import is_admin
from .content_common import KINDS, load_item
from .errors import BadInput, Conflict, Forbidden, NotFound
from .models import Comment, CustomView, User, WorkbookView


_WORKBOOK = KINDS["workbook"]


def _is_admin(cur: Any) -> bool:
    return bool(
        cur.principal.server_admin or is_admin(cur.principal.site_role)
    )


def _validate_custom_view_name(value: Any) -> str:
    if not isinstance(value, str):
        raise BadInput("invalid name")
    name = value.strip()
    if not 1 <= len(name) <= 100:
        raise BadInput("invalid name")
    return name


def _validate_workbook_view_name(
    db: Session,
    workbook_id: int,
    value: Any,
) -> str:
    if not isinstance(value, str):
        raise BadInput("invalid viewName")
    exists = (
        db.query(WorkbookView.id)
        .filter(
            WorkbookView.workbook_id == workbook_id,
            WorkbookView.name == value,
        )
        .first()
        is not None
    )
    if not exists:
        raise BadInput("invalid viewName")
    return value


def _custom_view_name_in_use(
    db: Session,
    workbook_id: int,
    owner_id: int,
    name: str,
    exclude_id: Optional[int] = None,
) -> bool:
    query = db.query(CustomView.id).filter(
        CustomView.workbook_id == workbook_id,
        CustomView.owner_id == owner_id,
        CustomView.name == name,
    )
    if exclude_id is not None:
        query = query.filter(CustomView.id != exclude_id)
    return query.first() is not None


def _custom_view_dict(view: CustomView, viewer_id: Optional[int] = None) -> Dict[str, Any]:
    # A default is personal: only its owner sees it as the default.
    is_default = bool(view.is_default) and (viewer_id is None or view.owner_id == viewer_id)
    return {
        "id": view.id,
        "workbookId": view.workbook_id,
        "ownerId": view.owner_id,
        "name": view.name,
        "viewName": view.view_name,
        "state": dict(view.state or {}),
        "shared": bool(view.shared),
        "isDefault": is_default,
        "createdAt": view.created_at.isoformat(),
    }


def _clear_other_defaults(db: Session, view: CustomView) -> None:
    """At most one default per owner, workbook and view."""
    db.query(CustomView).filter(
        CustomView.workbook_id == view.workbook_id,
        CustomView.owner_id == view.owner_id,
        CustomView.view_name == view.view_name,
        CustomView.id != view.id,
        CustomView.is_default.is_(True),
    ).update({"is_default": False}, synchronize_session=False)


def _comment_dict(comment: Comment, username: str) -> Dict[str, Any]:
    return {
        "id": comment.id,
        "workbookId": comment.workbook_id,
        "viewName": comment.view_name,
        "userId": comment.user_id,
        "userName": username,
        "body": comment.body,
        "createdAt": comment.created_at.isoformat(),
    }


def _load_custom_view(db: Session, cur: Any, view_id: int) -> CustomView:
    view = db.get(CustomView, view_id)
    if view is None:
        raise NotFound("not found")

    load_item(db, cur, _WORKBOOK, view.workbook_id, need="Read")

    # Private custom views are not exposed to anyone but their owner through
    # the custom-view endpoints, including when the id is guessed directly.
    if view.owner_id != cur.user.id and not bool(view.shared):
        raise NotFound("not found")
    return view


def list_custom_views(
    db: Session,
    cur: Any,
    workbook_id: int,
) -> List[Dict[str, Any]]:
    workbook = load_item(db, cur, _WORKBOOK, workbook_id, need="Read")
    views = (
        db.query(CustomView)
        .filter(
            CustomView.workbook_id == workbook.id,
            or_(
                CustomView.owner_id == cur.user.id,
                CustomView.shared.is_(True),
            ),
        )
        .order_by(CustomView.name, CustomView.id)
        .all()
    )
    return [_custom_view_dict(view, cur.user.id) for view in views]


def create_custom_view(
    db: Session,
    cur: Any,
    workbook_id: int,
    body: Dict[str, Any],
) -> Dict[str, Any]:
    workbook = load_item(db, cur, _WORKBOOK, workbook_id, need="Read")
    if not isinstance(body, dict):
        raise BadInput("invalid body")

    name = _validate_custom_view_name(body.get("name"))
    view_name = _validate_workbook_view_name(
        db, workbook.id, body.get("viewName")
    )

    state = body.get("state", {})
    if not isinstance(state, dict):
        raise BadInput("invalid state")

    shared = body.get("shared", False)
    if not isinstance(shared, bool):
        raise BadInput("invalid shared")

    is_default = body.get("isDefault", False)
    if not isinstance(is_default, bool):
        raise BadInput("invalid isDefault")

    owner_id = cur.user.id
    if _custom_view_name_in_use(db, workbook.id, owner_id, name):
        raise Conflict("custom view name already exists")

    view = CustomView(
        workbook_id=workbook.id,
        owner_id=owner_id,
        name=name,
        view_name=view_name,
        state=dict(state),
        shared=shared,
        is_default=is_default,
    )
    db.add(view)
    db.flush()
    if is_default:
        _clear_other_defaults(db, view)
    return _custom_view_dict(view, cur.user.id)


def update_custom_view(
    db: Session,
    cur: Any,
    view_id: int,
    changes: Dict[str, Any],
) -> Dict[str, Any]:
    view = _load_custom_view(db, cur, view_id)
    if view.owner_id != cur.user.id:
        raise Forbidden("not allowed")
    if not isinstance(changes, dict):
        raise BadInput("invalid body")

    validated: Dict[str, Any] = {}

    if "name" in changes:
        name = _validate_custom_view_name(changes["name"])
        if _custom_view_name_in_use(
            db,
            view.workbook_id,
            view.owner_id,
            name,
            exclude_id=view.id,
        ):
            raise Conflict("custom view name already exists")
        validated["name"] = name

    if "shared" in changes:
        shared = changes["shared"]
        if not isinstance(shared, bool):
            raise BadInput("invalid shared")
        validated["shared"] = shared

    if "isDefault" in changes:
        is_default = changes["isDefault"]
        if not isinstance(is_default, bool):
            raise BadInput("invalid isDefault")
        validated["is_default"] = is_default

    if "state" in changes:
        state = changes["state"]
        if not isinstance(state, dict):
            raise BadInput("invalid state")
        validated["state"] = dict(state)

    for attribute, value in validated.items():
        setattr(view, attribute, value)

    db.flush()
    if validated.get("is_default"):
        _clear_other_defaults(db, view)
    return _custom_view_dict(view, cur.user.id)


def delete_custom_view(db: Session, cur: Any, view_id: int) -> None:
    view = _load_custom_view(db, cur, view_id)
    if view.owner_id != cur.user.id and not _is_admin(cur):
        raise Forbidden("not allowed")
    db.delete(view)
    db.flush()


def list_comments(
    db: Session,
    cur: Any,
    workbook_id: int,
    view_name: Optional[str] = None,
) -> List[Dict[str, Any]]:
    workbook = load_item(
        db, cur, _WORKBOOK, workbook_id, need="ViewComments"
    )
    query = db.query(Comment).filter(
        Comment.workbook_id == workbook.id,
        Comment.deleted.is_(False),
    )
    if view_name is not None:
        query = query.filter(Comment.view_name == view_name)

    comments = query.order_by(Comment.created_at, Comment.id).all()
    user_ids = {comment.user_id for comment in comments}
    if user_ids:
        users = {
            user.id: user
            for user in db.query(User).filter(User.id.in_(user_ids)).all()
        }
    else:
        users = {}

    result: List[Dict[str, Any]] = []
    for comment in comments:
        user = users.get(comment.user_id)
        result.append(
            _comment_dict(comment, user.username if user is not None else "")
        )
    return result


def add_comment(
    db: Session,
    cur: Any,
    workbook_id: int,
    body: Any,
    view_name: Optional[str] = None,
) -> Dict[str, Any]:
    workbook = load_item(db, cur, _WORKBOOK, workbook_id, need="AddComment")

    if not isinstance(body, str):
        raise BadInput("invalid comment body")
    text = body.strip()
    if not 1 <= len(text) <= 10000:
        raise BadInput("invalid comment body")
    if view_name is not None and not isinstance(view_name, str):
        raise BadInput("invalid viewName")

    comment = Comment(
        workbook_id=workbook.id,
        view_name=view_name,
        user_id=cur.user.id,
        body=text,
        deleted=False,
    )
    db.add(comment)
    db.flush()
    return _comment_dict(comment, cur.user.username)


def delete_comment(db: Session, cur: Any, comment_id: int) -> None:
    comment = db.get(Comment, comment_id)
    if comment is None:
        raise NotFound("not found")

    workbook = load_item(
        db, cur, _WORKBOOK, comment.workbook_id, need="Read"
    )
    allowed = (
        comment.user_id == cur.user.id
        or _is_admin(cur)
        or access.can(
            db, cur.principal, "workbook", workbook, "Delete"
        )
    )
    if not allowed:
        raise Forbidden("not allowed")

    comment.deleted = True
    db.flush()
