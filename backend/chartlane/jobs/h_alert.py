# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Evaluate workbook data alerts and enqueue notification mail."""
import math
import operator
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from chartlane.jobs import query_exec, queue
from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import JobRow, Task
from chartlane.server import access
from chartlane.server.models import (
    SiteUser,
    User,
    Workbook,
    WorkbookRevision,
    utcnow,
)


_OPERATORS: Dict[str, Callable[[float, float], bool]] = {
    ">": operator.gt,
    ">=": operator.ge,
    "<": operator.lt,
    "<=": operator.le,
    "==": operator.eq,
    "!=": operator.ne,
}


def _parse_iso(value: Any) -> Optional[datetime]:
    """Parse stored ISO timestamps and normalise them to naive UTC."""
    if not isinstance(value, str) or not value:
        return None
    text = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def _job_time(job: JobRow) -> datetime:
    """Use the run's scheduled time, falling back to its actual claim time."""
    payload = job.payload if isinstance(job.payload, dict) else {}
    scheduled = _parse_iso(payload.get("scheduledFor"))
    if scheduled is not None:
        return scheduled
    for candidate in (job.started_at, job.run_at):
        if candidate is not None:
            if candidate.tzinfo is not None:
                return candidate.astimezone(timezone.utc).replace(tzinfo=None)
            return candidate
    return utcnow()


def _number(raw: Any, name: str) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise PermanentFailure("The data alert %s must be a number" % name)
    value = float(raw)
    if not math.isfinite(value):
        raise PermanentFailure("The data alert %s must be finite" % name)
    return value


def _configuration(
    params: Dict[str, Any],
) -> Tuple[str, str, str, str, float, Any, float]:
    sheet = params.get("sheet")
    measure = params.get("measure")
    agg = params.get("agg")
    op = params.get("op")
    if not isinstance(sheet, str) or not sheet:
        raise PermanentFailure("The data alert has no sheet")
    if not isinstance(measure, str) or not measure:
        raise PermanentFailure("The data alert has no measure")
    if not isinstance(agg, str) or not agg:
        raise PermanentFailure("The data alert has no aggregation")
    if not isinstance(op, str) or op not in _OPERATORS:
        raise PermanentFailure("Unknown data alert operator: %s" % op)

    raw_threshold = params.get("threshold")
    threshold = _number(raw_threshold, "threshold")
    cooldown = _number(params.get("cooldownMinutes", 60), "cooldownMinutes")
    if cooldown < 0:
        raise PermanentFailure("The data alert cooldownMinutes cannot be negative")
    return sheet, measure, agg, op, threshold, raw_threshold, cooldown


def _row_value(row: Any, column: Dict[str, Any], index: int) -> Any:
    if isinstance(row, (list, tuple)):
        if index >= len(row):
            raise PermanentFailure("The alert query row has too few values")
        return row[index]

    if isinstance(row, dict):
        keys = (
            column.get("key"),
            column.get("name"),
            column.get("label"),
            column.get("alias"),
            column.get("field"),
        )
        for key in keys:
            if isinstance(key, str) and key in row:
                return row[key]
        values = list(row.values())
        if index < len(values):
            return values[index]

    if index == 0 and not isinstance(row, (list, tuple, dict)):
        return row
    raise PermanentFailure("The alert query returned an invalid first row")


def _measure_value(result: Dict[str, Any], measure: str, agg: str) -> float:
    if not isinstance(result, dict):
        raise PermanentFailure("The alert query returned no result")
    columns = result.get("columns")
    rows = result.get("rows")
    if not isinstance(rows, (list, tuple)) or not rows:
        raise PermanentFailure("The alert query returned no rows")
    if not isinstance(columns, (list, tuple)):
        raise PermanentFailure("The alert query returned no columns")

    first_row = rows[0]
    for index, column in enumerate(columns):
        if (
            isinstance(column, dict)
            and column.get("field") == measure
            and column.get("agg") == agg
        ):
            raw = _row_value(first_row, column, index)
            try:
                value = float(raw)
            except (TypeError, ValueError, OverflowError) as error:
                raise PermanentFailure(
                    "The alert measure %s is not numeric" % measure
                ) from error
            if not math.isfinite(value):
                raise PermanentFailure(
                    "The alert measure %s is not finite" % measure
                )
            return value

    raise PermanentFailure(
        "The alert query returned no column for %s with aggregation %s"
        % (measure, agg)
    )


def _site_principal(db: Session, user: User, site_id: int) -> Optional[Any]:
    """Return a principal for a site member or a server administrator."""
    if user.server_admin:
        return access.principal_for(db, user, site_id)

    membership = (
        db.query(SiteUser)
        .filter(SiteUser.site_id == site_id, SiteUser.user_id == user.id)
        .first()
    )
    if membership is None:
        return None
    return access.principal_for(db, user, site_id)


def _owner_email(owner: User) -> str:
    email = (owner.email or "").strip()
    if email:
        return email

    # Match the subscription handler's treatment of a bootstrap administrator
    # whose explicit email address was never populated.
    if owner.server_admin:
        username = (owner.username or "").strip()
        if re.fullmatch(r"[^@\s]+@[^@\s]+", username):
            return username
        if re.fullmatch(r"[A-Za-z0-9_.-]+", username):
            return "%s@localhost" % username
    return ""


def _recipients(
    db: Session,
    site_id: int,
    workbook: Workbook,
    owner: User,
    user_ids: Any,
) -> List[str]:
    """Return the owner and explicitly invited readers who have email addresses."""
    recipients: List[str] = []
    seen_users = {owner.id}
    seen_emails = set()

    def add_email(user: User, *, owner_fallback: bool = False) -> None:
        email = (
            _owner_email(user)
            if owner_fallback
            else (user.email or "").strip()
        )
        folded = email.casefold()
        if email and folded not in seen_emails:
            seen_emails.add(folded)
            recipients.append(email)

    add_email(owner, owner_fallback=True)
    if not isinstance(user_ids, (list, tuple)):
        return recipients

    for user_id in user_ids:
        if isinstance(user_id, bool) or not isinstance(user_id, int):
            continue
        if user_id in seen_users:
            continue
        seen_users.add(user_id)
        user = db.get(User, user_id)
        if user is None:
            continue
        principal = _site_principal(db, user, site_id)
        if principal is None:
            continue
        if "Read" in access.capabilities(db, principal, "workbook", workbook):
            add_email(user)
    return recipients


def _task_and_workbook(db: Session, job: JobRow) -> Tuple[Task, Workbook, dict]:
    payload = job.payload if isinstance(job.payload, dict) else {}
    task_id = job.task_id if job.task_id is not None else payload.get("taskId")
    if isinstance(task_id, bool) or not isinstance(task_id, int):
        raise PermanentFailure("The data alert job has no task")
    task = db.get(Task, task_id)
    if task is None or task.kind != "data_alert":
        raise PermanentFailure("The data alert task no longer exists")
    if task.target_type != "workbook":
        raise PermanentFailure("A data alert must target a workbook")

    workbook = db.get(Workbook, task.target_id)
    if workbook is None or workbook.site_id != task.site_id:
        raise PermanentFailure("The data alert workbook no longer exists")
    revision = (
        db.query(WorkbookRevision)
        .filter(
            WorkbookRevision.workbook_id == workbook.id,
            WorkbookRevision.number == workbook.current_revision,
        )
        .first()
    )
    content = revision.content if revision is not None else None
    if not isinstance(content, dict):
        raise PermanentFailure("The workbook has no current content")
    return task, workbook, content


@register("data_alert")
def handle_data_alert(db: Session, job: JobRow) -> Dict[str, Any]:
    """Evaluate one alert, persist its cooldown state, and enqueue any mail."""
    task, workbook, content = _task_and_workbook(db, job)
    if task.owner_id is None:
        raise PermanentFailure("The data alert has no owner")
    owner = db.get(User, task.owner_id)
    if owner is None:
        raise PermanentFailure("The data alert owner no longer exists")

    principal = _site_principal(db, owner, task.site_id)
    if principal is None or "Read" not in access.capabilities(
        db, principal, "workbook", workbook
    ):
        raise PermanentFailure(
            "the data alert owner can no longer view this workbook"
        )

    params = task.params if isinstance(task.params, dict) else {}
    sheet, measure, agg, op, threshold, raw_threshold, cooldown = _configuration(
        params
    )
    try:
        query_result = query_exec.run_sheet_as(
            db, owner, task.site_id, content, sheet
        )
    except ValueError as error:
        raise PermanentFailure(str(error)) from error

    value = _measure_value(query_result, measure, agg)
    breached = bool(_OPERATORS[op](value, threshold))
    moment = _job_time(job)

    previous = params.get("_state")
    previous_state = dict(previous) if isinstance(previous, dict) else {}
    was_breached = previous_state.get("breached") is True
    last_alert_at = _parse_iso(previous_state.get("lastAlertAt"))
    cooldown_delta = timedelta(minutes=cooldown)
    should_alert = breached and (
        not was_breached
        or last_alert_at is None
        or moment - last_alert_at >= cooldown_delta
    )

    state = dict(previous_state)
    state.setdefault("lastAlertAt", None)
    state["breached"] = breached
    sent = 0
    suppressed = False

    if should_alert:
        recipients = _recipients(
            db, task.site_id, workbook, owner, params.get("userIds")
        )
        if recipients:
            base_url = (
                os.environ.get("CHARTLANE_RENDER_BASE_URL")
                or "http://localhost:8750"
            ).rstrip("/")
            link = "%s/server#/workbooks/%d" % (base_url, workbook.id)
            subject = "[ChartLane] Alert: %s %s %s in %s" % (
                measure,
                op,
                raw_threshold,
                workbook.name,
            )
            text = (
                "A ChartLane data alert has been triggered.\n\n"
                "Workbook: %s\n"
                "Sheet: %s\n"
                "Measure: %s (%s)\n"
                "Value: %s\n"
                "Condition: %s %s %s\n\n"
                "Open the workbook: %s\n"
                % (
                    workbook.name,
                    sheet,
                    measure,
                    agg,
                    value,
                    measure,
                    op,
                    raw_threshold,
                    link,
                )
            )
            mail_job = queue.enqueue(
                db,
                "mail",
                payload={"to": recipients, "subject": subject, "text": text},
                site_id=task.site_id,
                now=moment,
            )
            if mail_job is not None:
                sent = len(recipients)
                state["lastAlertAt"] = moment.isoformat()
    elif breached:
        suppressed = True

    updated_params = dict(params)
    updated_params["_state"] = state
    task.params = updated_params
    task.last_status = "succeeded"
    task.last_run_at = moment
    task.consecutive_failures = 0
    db.flush()

    result: Dict[str, Any] = {
        "value": value,
        "breached": breached,
        "sent": sent,
    }
    if suppressed:
        result["suppressed"] = True
    return result


__all__ = ["handle_data_alert"]
