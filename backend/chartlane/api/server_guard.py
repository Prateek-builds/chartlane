# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Permission guards for ChartLane's existing, non-server API routes."""
from dataclasses import dataclass
from typing import Container, NoReturn, Optional

from fastapi import Depends, HTTPException, Request
from sqlalchemy import func
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.identity import ANONYMOUS, ViewerContext
from chartlane.server import access, events, provisioning, security
from chartlane.server.bootstrap import get_session_factory
from chartlane.server.capabilities import LEADER_ROLES
from chartlane.server.config import get_settings
from chartlane.server.errors import ServiceUnavailable
from chartlane.server.models import DataSource, Site, Workbook, WorkbookDataSource


AUTHOR_ROLES = LEADER_ROLES
CREATOR_ROLES = frozenset(
    {"Creator", "SiteAdministratorCreator", "ServerAdministrator"}
)

_WORKBOOK_VERBS = {
    "Read": "view",
    "Write": "save",
    "Delete": "delete",
    "ExportXml": "download",
}


@dataclass
class Caller:
    cur: Optional[Current]
    viewer: ViewerContext
    db: Session

    @property
    def anonymous(self) -> bool:
        return self.cur is None

    @property
    def principal(self) -> Optional[access.Principal]:
        return self.cur.principal if self.cur is not None else None

    @property
    def role(self) -> Optional[str]:
        principal = self.principal
        return principal.site_role if principal is not None else None


def get_caller(
    request: Request, db: Session = Depends(get_db)
) -> Caller:
    settings = get_settings()
    cookie_token = request.cookies.get(security.COOKIE_NAME)
    token = cookie_token

    authorization = request.headers.get("Authorization", "")
    scheme, _, value = authorization.partition(" ")
    bearer = scheme.lower() == "bearer"
    if bearer:
        token = value.strip()

    if not token:
        if settings.dev:
            return Caller(cur=None, viewer=ANONYMOUS, db=db)
        raise HTTPException(401, "Not signed in")

    # A locked or restarting database is "try again", never "signed out".
    try:
        verified = security.verify_token(db, token, settings)
        if verified is None:
            raise HTTPException(401, "Not signed in")

        user, site_id, auth_session = verified
        site = db.get(Site, site_id)
        if site is None:
            raise HTTPException(401, "Not signed in")
        principal = access.principal_for(db, user, site_id)
        if principal is None:
            raise HTTPException(401, "Not signed in")
    except (ServiceUnavailable, OperationalError, PoolTimeoutError):
        raise HTTPException(503, security.DB_BUSY_MESSAGE) from None

    if (
        not bearer
        and cookie_token
        and request.method.upper() in {"POST", "PUT", "PATCH", "DELETE"}
        and request.headers.get("X-ChartLane-Client") != "web"
    ):
        raise HTTPException(403, "Missing client header")

    cur = Current(
        user=user,
        site=site,
        principal=principal,
        session=auth_session,
    )
    viewer = provisioning.build_viewer_context(db, user, site.id)
    return Caller(cur=cur, viewer=viewer, db=db)


def deny(
    caller: Caller, item_type: str, item_id: int, message: str
) -> NoReturn:
    cur = caller.cur
    if cur is not None:
        db2 = get_session_factory()()
        try:
            events.log_event(
                db2,
                cur.site.id,
                cur.user.id,
                "denied",
                item_type,
                item_id,
                {"message": message},
            )
            db2.commit()
        except Exception:
            db2.rollback()
            raise
        finally:
            db2.close()
    raise HTTPException(403, message)


def require_role(
    caller: Caller, roles: Container[str], what: str
) -> None:
    cur = caller.cur
    if cur is None:
        return
    if caller.role not in roles:
        deny(
            caller,
            "site",
            cur.site.id,
            "You do not have permission to %s." % what,
        )


def find_workbook(
    caller: Caller,
    wid: Optional[int] = None,
    name: Optional[str] = None,
) -> Optional[Workbook]:
    cur = caller.cur
    if cur is None:
        return None

    db = caller.db
    principal = cur.principal
    if wid is not None:
        workbook = (
            db.query(Workbook)
            .filter(
                Workbook.id == wid,
                Workbook.site_id == principal.site_id,
            )
            .first()
        )
        if workbook is None:
            raise HTTPException(404, "Workbook not found")
        return workbook

    if name is None:
        return None

    matches = (
        db.query(Workbook)
        .filter(
            Workbook.site_id == principal.site_id,
            func.lower(Workbook.name) == name.lower(),
        )
        .order_by(Workbook.id)
        .all()
    )
    if not matches:
        raise HTTPException(404, "Workbook not found")

    if len(matches) > 1:
        readable = access.readable_ids(db, principal, "workbook")
        matches = [wb for wb in matches if wb.id in readable]
        if len(matches) > 1:
            raise HTTPException(
                409, "Several workbooks have this name; use the workbook id"
            )
        if not matches:
            raise HTTPException(404, "Workbook not found")

    return matches[0]


def require_workbook(
    caller: Caller,
    capability: str,
    wid: Optional[int] = None,
    name: Optional[str] = None,
) -> Optional[Workbook]:
    workbook = find_workbook(caller, wid=wid, name=name)
    if workbook is None:
        return None

    cur = caller.cur
    if cur is None:
        return None
    if capability not in access.capabilities(
        caller.db, cur.principal, "workbook", workbook
    ):
        verb = _WORKBOOK_VERBS.get(capability, capability.lower())
        deny(
            caller,
            "workbook",
            workbook.id,
            "You do not have permission to %s this workbook." % verb,
        )
    return workbook


def check_query(
    caller: Caller,
    wid: Optional[int] = None,
    name: Optional[str] = None,
) -> None:
    cur = caller.cur
    if cur is None:
        return

    if wid is None and name is None:
        require_role(caller, AUTHOR_ROLES, "query data sources")
        return

    workbook = require_workbook(caller, "Read", wid=wid, name=name)
    if workbook is None:
        return

    sources = (
        caller.db.query(DataSource)
        .join(
            WorkbookDataSource,
            WorkbookDataSource.datasource_id == DataSource.id,
        )
        .filter(WorkbookDataSource.workbook_id == workbook.id)
        .order_by(DataSource.id)
        .all()
    )
    for datasource in sources:
        if not access.can(
            caller.db,
            cur.principal,
            "datasource",
            datasource,
            "Connect",
        ):
            deny(
                caller,
                "datasource",
                datasource.id,
                "You do not have permission to connect to data source %s."
                % datasource.name,
            )
