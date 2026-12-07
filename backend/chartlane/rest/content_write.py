# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Write endpoints for workbooks, data sources, and their tags."""
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Optional

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import content_list, content_manage, models
from chartlane.server.content_common import KINDS
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound

from .common import RestError, rest_current, site_guard
from .datasources import _current_content, _serialize_datasource
from .workbooks_views import _workbook_body

try:
    from .common import as_bool, as_list
except ImportError:
    # Keep this router importable with older common.py revisions. Newer
    # revisions provide the shared normalizers imported above.
    def as_list(value: Any) -> List[Any]:
        if value is None:
            return []
        if isinstance(value, list):
            return value
        if isinstance(value, tuple):
            return list(value)
        return [value]

    def as_bool(value: Any) -> bool:
        if isinstance(value, bool):
            return value
        if isinstance(value, int) and not isinstance(value, bool):
            if value in (0, 1):
                return bool(value)
            raise ValueError("expected a boolean")
        if isinstance(value, str):
            normalized = value.strip().casefold()
            if normalized in ("true", "1", "yes"):
                return True
            if normalized in ("false", "0", "no"):
                return False
        raise ValueError("expected a boolean")

try:
    from .errors import invalid_attribute, missing_attribute, not_found, translate
except ImportError:
    # The shared error helpers were added after the first REST routers. These
    # equivalents also allow this module to be used with an older rest package.
    def not_found(resource: str) -> RestError:
        return RestError(
            404,
            "404000",
            "Not Found",
            "%s not found" % resource,
        )

    def missing_attribute(attribute: str) -> RestError:
        return RestError(
            400,
            "400002",
            "Bad Request",
            "Missing required attribute '%s'" % attribute,
        )

    def invalid_attribute(attribute: str) -> RestError:
        return RestError(
            400,
            "400003",
            "Bad Request",
            "Invalid value for attribute '%s'" % attribute,
        )

    def _service_detail(exc: Exception) -> str:
        detail = getattr(exc, "detail", None)
        if detail:
            return str(detail)
        return str(exc) or "The request could not be completed"

    @contextmanager
    def translate(resource: str) -> Iterator[None]:
        try:
            yield
        except NotFound:
            raise not_found(resource) from None
        except Forbidden as exc:
            raise RestError(
                403,
                "403002",
                "Forbidden",
                _service_detail(exc),
            ) from None
        except Conflict as exc:
            raise RestError(
                409,
                "409000",
                "Conflict",
                _service_detail(exc),
            ) from None
        except BadInput as exc:
            raise RestError(
                400,
                "400003",
                "Bad Request",
                _service_detail(exc),
            ) from None


router = APIRouter()

_MISSING = object()


def _path_id(raw_value: str, resource: str) -> int:
    try:
        value = int(raw_value)
    except (TypeError, ValueError):
        raise not_found(resource) from None
    if value < 1:
        raise not_found(resource)
    return value


def _attribute_id(raw_value: Any, attribute: str) -> int:
    if (
        raw_value is None
        or isinstance(raw_value, bool)
        or isinstance(raw_value, float)
        or isinstance(raw_value, (dict, list, tuple, set))
    ):
        raise invalid_attribute(attribute)
    try:
        value = int(raw_value)
    except (TypeError, ValueError, OverflowError):
        raise invalid_attribute(attribute) from None
    if value < 1:
        raise invalid_attribute(attribute)
    return value


def _section(payload: Optional[Dict[str, Any]], name: str) -> Dict[str, Any]:
    if not isinstance(payload, dict) or name not in payload:
        raise missing_attribute(name)
    section = payload[name]
    if not isinstance(section, dict):
        raise invalid_attribute(name)
    return section


def _nested_id(section: Dict[str, Any], name: str) -> Optional[int]:
    if name not in section:
        return None
    nested = section[name]
    if not isinstance(nested, dict):
        raise invalid_attribute(name)
    if "id" not in nested:
        raise missing_attribute("%s.id" % name)
    return _attribute_id(nested["id"], "%s.id" % name)


def _boolean(value: Any, attribute: str) -> bool:
    if value is None or isinstance(value, (dict, list, tuple, set)):
        raise invalid_attribute(attribute)
    try:
        normalized = as_bool(value)
    except (TypeError, ValueError, AttributeError):
        raise invalid_attribute(attribute) from None
    if not isinstance(normalized, bool):
        raise invalid_attribute(attribute)
    return normalized


def _load_item(
    db: Session,
    cur: Current,
    kind: Any,
    item_id: int,
    resource: str,
) -> Any:
    model = kind.item
    item = (
        db.query(model)
        .filter(
            model.id == item_id,
            model.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if item is None:
        raise not_found(resource)
    return item


def _project_for(db: Session, item: Any) -> Optional[models.Project]:
    return (
        db.query(models.Project)
        .filter(
            models.Project.id == item.project_id,
            models.Project.site_id == item.site_id,
        )
        .one_or_none()
    )


def _workbook_response(
    db: Session,
    cur: Current,
    workbook_id: int,
) -> Dict[str, Any]:
    workbook = _load_item(
        db,
        cur,
        KINDS["workbook"],
        workbook_id,
        "Workbook",
    )
    return {
        "workbook": _workbook_body(
            workbook,
            _project_for(db, workbook),
        )
    }


def _datasource_response(
    db: Session,
    cur: Current,
    datasource_id: int,
) -> Dict[str, Any]:
    datasource = _load_item(
        db,
        cur,
        KINDS["datasource"],
        datasource_id,
        "Datasource",
    )
    return {
        "datasource": _serialize_datasource(
            datasource,
            _project_for(db, datasource),
            _current_content(db, datasource),
        )
    }


def _tag_labels(raw_tags: Any) -> List[str]:
    if not isinstance(raw_tags, (list, tuple)):
        return []

    labels: List[str] = []
    for raw_tag in raw_tags:
        if isinstance(raw_tag, dict):
            label = raw_tag.get("label", raw_tag.get("name"))
        else:
            label = raw_tag
        if label is not None:
            labels.append(str(label))
    return labels


def _requested_tag_labels(tags_section: Dict[str, Any]) -> List[str]:
    if "tag" not in tags_section:
        raise missing_attribute("tag")

    labels: List[str] = []
    for raw_tag in as_list(tags_section.get("tag")):
        if not isinstance(raw_tag, dict):
            raise invalid_attribute("tag")
        if "label" not in raw_tag:
            raise missing_attribute("label")

        label = raw_tag["label"]
        if not isinstance(label, str):
            raise invalid_attribute("label")
        label = label.strip()
        if not label:
            raise invalid_attribute("label")
        if label not in labels:
            labels.append(label)
    return labels


def _tags_body(labels: List[str]) -> Dict[str, Any]:
    return {
        "tags": {
            "tag": [{"label": label} for label in labels],
        }
    }


def _add_tags(
    db: Session,
    cur: Current,
    kind: Any,
    item_id: int,
    resource: str,
    payload: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    tags_section = _section(payload, "tags")
    requested = _requested_tag_labels(tags_section)
    item = _load_item(db, cur, kind, item_id, resource)

    merged = _tag_labels(item.tags)
    for label in requested:
        if label not in merged:
            merged.append(label)

    with translate(resource):
        content_manage.patch_item(
            db,
            cur,
            kind,
            item_id,
            changes={"tags": merged},
        )

    # Return the persisted, validated list rather than merely echoing input.
    return _tags_body(_tag_labels(item.tags))


def _remove_tag(
    db: Session,
    cur: Current,
    kind: Any,
    item_id: int,
    resource: str,
    label: str,
) -> None:
    item = _load_item(db, cur, kind, item_id, resource)
    existing = _tag_labels(item.tags)
    if label not in existing:
        raise not_found("Tag")

    remaining = [
        existing_label
        for existing_label in existing
        if existing_label != label
    ]
    with translate(resource):
        content_manage.patch_item(
            db,
            cur,
            kind,
            item_id,
            changes={"tags": remaining},
        )


@router.put("/sites/{site_id}/workbooks/{workbook_id}")
def update_workbook(
    site_id: str,
    workbook_id: str,
    payload: Optional[Dict[str, Any]] = Body(None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    item_id = _path_id(workbook_id, "Workbook")
    workbook = _section(payload, "workbook")

    changes: Dict[str, Any] = {}
    if "name" in workbook:
        changes["name"] = workbook["name"]
    if "description" in workbook:
        changes["description"] = workbook["description"]

    show_tabs: Any = _MISSING
    if "showTabs" in workbook:
        show_tabs = _boolean(workbook["showTabs"], "showTabs")
        changes["showTabs"] = show_tabs

    project_id = _nested_id(workbook, "project")
    owner_id = _nested_id(workbook, "owner")
    if owner_id is not None:
        changes["ownerId"] = owner_id

    with translate("Workbook"):
        if project_id is not None:
            content_manage.move_item(
                db,
                cur,
                KINDS["workbook"],
                item_id,
                project_id,
            )

        # A project-only update must not additionally require item Write
        # permission after move_item has performed its own permission checks.
        if changes or project_id is None:
            content_manage.patch_item(
                db,
                cur,
                KINDS["workbook"],
                item_id,
                changes=changes,
            )

    if show_tabs is not _MISSING:
        # Some M7 patch_item revisions ignore showTabs. The patch above still
        # performs the Write check; complete the ORM mapping here when needed.
        item = _load_item(
            db,
            cur,
            KINDS["workbook"],
            item_id,
            "Workbook",
        )
        if item.show_tabs != show_tabs:
            item.show_tabs = show_tabs
            item.updated_at = models.utcnow()
            db.flush()

    return _workbook_response(db, cur, item_id)


@router.delete("/sites/{site_id}/workbooks/{workbook_id}", status_code=204)
def delete_workbook(
    site_id: str,
    workbook_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Response:
    site_guard(cur, site_id)
    item_id = _path_id(workbook_id, "Workbook")
    with translate("Workbook"):
        content_manage.delete_item(
            db,
            cur,
            KINDS["workbook"],
            item_id,
        )
    return Response(status_code=204)


@router.put("/sites/{site_id}/datasources/{datasource_id}")
def update_datasource(
    site_id: str,
    datasource_id: str,
    payload: Optional[Dict[str, Any]] = Body(None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    item_id = _path_id(datasource_id, "Datasource")
    datasource = _section(payload, "datasource")

    changes: Dict[str, Any] = {}
    if "name" in datasource:
        changes["name"] = datasource["name"]
    if "description" in datasource:
        changes["description"] = datasource["description"]

    project_id = _nested_id(datasource, "project")

    certified: Any = _MISSING
    if "isCertified" in datasource:
        certified = _boolean(datasource["isCertified"], "isCertified")

    certification_note: Any = _MISSING
    if "certificationNote" in datasource:
        certification_note = datasource["certificationNote"]

    needs_certification = (
        certified is not _MISSING or certification_note is not _MISSING
    )
    current = None
    if needs_certification:
        current = _load_item(
            db,
            cur,
            KINDS["datasource"],
            item_id,
            "Datasource",
        )

    with translate("Datasource"):
        if project_id is not None:
            content_manage.move_item(
                db,
                cur,
                KINDS["datasource"],
                item_id,
                project_id,
            )

        # Certification has its own permission rules and does not require an
        # additional item Write check unless metadata is also being patched.
        if changes or (project_id is None and not needs_certification):
            content_manage.patch_item(
                db,
                cur,
                KINDS["datasource"],
                item_id,
                changes=changes,
            )

        if needs_certification and current is not None:
            desired_certified = (
                bool(current.certified)
                if certified is _MISSING
                else certified
            )
            desired_note = (
                (current.certification_note or "")
                if certification_note is _MISSING
                else certification_note
            )
            content_list.certify(
                db,
                cur,
                item_id,
                desired_certified,
                desired_note,
            )

    return _datasource_response(db, cur, item_id)


@router.delete("/sites/{site_id}/datasources/{datasource_id}", status_code=204)
def delete_datasource(
    site_id: str,
    datasource_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Response:
    site_guard(cur, site_id)
    item_id = _path_id(datasource_id, "Datasource")
    with translate("Datasource"):
        content_manage.delete_item(
            db,
            cur,
            KINDS["datasource"],
            item_id,
        )
    return Response(status_code=204)


@router.put("/sites/{site_id}/workbooks/{workbook_id}/tags")
def add_workbook_tags(
    site_id: str,
    workbook_id: str,
    payload: Optional[Dict[str, Any]] = Body(None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    item_id = _path_id(workbook_id, "Workbook")
    return _add_tags(
        db,
        cur,
        KINDS["workbook"],
        item_id,
        "Workbook",
        payload,
    )


@router.delete(
    "/sites/{site_id}/workbooks/{workbook_id}/tags/{label}",
    status_code=204,
)
def delete_workbook_tag(
    site_id: str,
    workbook_id: str,
    label: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Response:
    site_guard(cur, site_id)
    item_id = _path_id(workbook_id, "Workbook")
    _remove_tag(
        db,
        cur,
        KINDS["workbook"],
        item_id,
        "Workbook",
        label,
    )
    return Response(status_code=204)


@router.put("/sites/{site_id}/datasources/{datasource_id}/tags")
def add_datasource_tags(
    site_id: str,
    datasource_id: str,
    payload: Optional[Dict[str, Any]] = Body(None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    item_id = _path_id(datasource_id, "Datasource")
    return _add_tags(
        db,
        cur,
        KINDS["datasource"],
        item_id,
        "Datasource",
        payload,
    )


@router.delete(
    "/sites/{site_id}/datasources/{datasource_id}/tags/{label}",
    status_code=204,
)
def delete_datasource_tag(
    site_id: str,
    datasource_id: str,
    label: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Response:
    site_guard(cur, site_id)
    item_id = _path_id(datasource_id, "Datasource")
    _remove_tag(
        db,
        cur,
        KINDS["datasource"],
        item_id,
        "Datasource",
        label,
    )
    return Response(status_code=204)
