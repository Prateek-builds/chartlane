# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Retention maintenance for finished jobs, sessions and directory sync."""
import os
from datetime import datetime, timedelta
from typing import Dict, Iterable, Optional, Set

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.jobs import queue
from chartlane.jobs.models import ExportResult, JobRow
from chartlane.server.config import get_settings
from chartlane.server.models import AuthSession, Site, utcnow


DEFAULT_JOB_RETENTION_DAYS = 30
SESSION_RETENTION_DAYS = 7
EXPORT_RESULT_RETENTION_HOURS = 1
TERMINAL_JOB_STATUSES = ("succeeded", "failed", "cancelled")


def purge_old(
    db: Session,
    now: Optional[datetime] = None,
    retention_days: Optional[int] = None,
) -> Dict[str, int]:
    """Delete old jobs, sessions and export files without committing."""
    moment = now if now is not None else utcnow()
    if retention_days is None:
        retention_days = int(
            os.environ.get(
                "CHARTLANE_JOB_RETENTION_DAYS",
                str(DEFAULT_JOB_RETENTION_DAYS),
            )
        )

    job_cutoff = moment - timedelta(days=retention_days)
    session_cutoff = moment - timedelta(days=SESSION_RETENTION_DAYS)
    export_cutoff = moment - timedelta(
        hours=EXPORT_RESULT_RETENTION_HOURS
    )

    # Delete downloadable bytes before old job rows so the explicit export
    # count also covers databases that cascade from jobs to export results.
    export_statement = (
        sa.delete(ExportResult)
        .where(ExportResult.created_at < export_cutoff)
        .execution_options(synchronize_session=False)
    )
    export_result = db.execute(export_statement)

    job_statement = (
        sa.delete(JobRow)
        .where(
            JobRow.status.in_(TERMINAL_JOB_STATUSES),
            JobRow.finished_at.is_not(None),
            JobRow.finished_at < job_cutoff,
        )
        .execution_options(synchronize_session=False)
    )
    job_result = db.execute(job_statement)

    session_statement = (
        sa.delete(AuthSession)
        .where(
            sa.or_(
                AuthSession.expires_at < session_cutoff,
                sa.and_(
                    AuthSession.revoked.is_(True),
                    AuthSession.created_at < session_cutoff,
                ),
            )
        )
        .execution_options(synchronize_session=False)
    )
    session_result = db.execute(session_statement)

    db.flush()
    return {
        "jobs": int(job_result.rowcount or 0),
        "sessions": int(session_result.rowcount or 0),
        "exports": int(export_result.rowcount or 0),
    }


def _existing_dedupe_keys(
    db: Session,
    dedupe_keys: Iterable[str],
) -> Set[str]:
    """Return existing daily keys, including keys on terminal jobs."""
    keys = list(dedupe_keys)
    if not keys:
        return set()

    # Flush explicitly so jobs enqueued earlier in this transaction are visible
    # even when a caller has disabled autoflush.
    db.flush()
    statement = sa.select(JobRow.dedupe_key).where(
        JobRow.dedupe_key.in_(keys)
    )
    return {
        key
        for key in db.scalars(statement)
        if key is not None
    }


def _dedupe_exists(db: Session, dedupe_key: str) -> bool:
    """Check a daily key against jobs in every status, including terminal."""
    return dedupe_key in _existing_dedupe_keys(db, (dedupe_key,))


def ensure_daily_purge(
    db: Session,
    now: Optional[datetime] = None,
) -> Optional[JobRow]:
    """Enqueue the daily purge and any enabled per-site LDAP directory syncs.

    The purge is enqueued once per UTC day, including after earlier runs
    finish. When LDAP authentication is enabled, one ``ldap_sync`` job is also
    enqueued for every Site row per UTC day. Both kinds of daily dedupe key are
    checked against jobs in any status, so terminal jobs still prevent a
    duplicate later that day.
    """
    moment = now if now is not None else utcnow()
    day = moment.strftime("%Y-%m-%d")
    purge_key = "purge:%s" % day

    ldap_enabled = "ldap" in get_settings().auth_providers
    sites = (
        list(db.scalars(sa.select(Site).order_by(Site.id)))
        if ldap_enabled
        else []
    )

    # Read all existing daily keys before inserting anything, then update the
    # set after every enqueue. This deduplicates repeated maintenance calls as
    # well as multiple sites processed by one call, without relying on the
    # queue's queued/running-only dedupe rule.
    requested_keys = [purge_key]
    requested_keys.extend(
        "ldap-sync:%d:%s" % (site.id, day) for site in sites
    )
    existing_keys = _existing_dedupe_keys(db, requested_keys)

    purge_job: Optional[JobRow] = None
    if purge_key not in existing_keys:
        purge_job = queue.enqueue(
            db,
            "purge",
            priority=-5,
            dedupe_key=purge_key,
            now=moment,
        )
        existing_keys.add(purge_key)

    for site in sites:
        dedupe_key = "ldap-sync:%d:%s" % (site.id, day)
        if dedupe_key in existing_keys:
            continue
        queue.enqueue(
            db,
            "ldap_sync",
            payload={"siteId": site.id},
            site_id=site.id,
            dedupe_key=dedupe_key,
            now=moment,
        )
        existing_keys.add(dedupe_key)

    return purge_job
