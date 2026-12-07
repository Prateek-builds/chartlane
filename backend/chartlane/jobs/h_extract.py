# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Job handler for refreshing published data source extracts."""

from datetime import timedelta
from time import monotonic

from chartlane.connectors.customsql import substitute_parameters
from chartlane.connectors.registry import create_connector
from chartlane.data.run import _quote_duckdb, _spec
from chartlane.extracts.refresh import refresh_extract
from chartlane.jobs import alerts
from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import Task
from chartlane.jobs.stores import extract_key, get_extract_store
from chartlane.server import models as m
from chartlane.server.models import utcnow
from chartlane.server.provisioning import build_viewer_context


@register("extract_refresh")
def extract_refresh(db, job) -> dict:
    """Refresh the targeted extract and update its originating task."""
    clock_started = monotonic()
    payload = job.payload or {}
    task_id = payload.get("taskId")
    task = None
    if task_id is not None:
        task = db.query(Task).filter_by(id=task_id).one_or_none()

    try:
        data_source = (
            db.query(m.DataSource)
            .filter_by(id=payload.get("targetId"), site_id=job.site_id)
            .one_or_none()
        )
        if data_source is None:
            raise PermanentFailure("data source not found")

        revision = (
            db.query(m.DataSourceRevision)
            .filter_by(
                datasource_id=data_source.id,
                number=data_source.current_revision,
            )
            .one_or_none()
        )
        content = (revision.content if revision is not None else None) or {}
        nested = content.get("datasource")
        if isinstance(nested, dict):
            content = nested

        if content.get("kind") in ("extract", "store") or not content.get(
            "connection"
        ):
            raise PermanentFailure("this data source cannot be refreshed")

        connection = content.get("connection") or {}
        if (
            content.get("kind") in ("exasol", "mysql", "postgres")
            and not connection.get("secret_ref")
            and "credentials" not in connection
        ):
            raise PermanentFailure(
                "credentials needed: an administrator must set the "
                "credentials of this data source"
            )

        params = payload.get("params") or {}
        extract_options = content.get("extract") or {}
        mode = params.get("mode") or extract_options.get("mode") or "full"
        key = params.get("key") or extract_options.get("key")

        sql = params.get("sql")
        if not sql:
            custom_sql = content.get("custom_sql")
            if custom_sql:
                sql = substitute_parameters(custom_sql, {})
            else:
                sql = "SELECT * FROM %s" % _quote_duckdb(
                    content.get("table") or ""
                )

        viewer = None
        if task is not None and task.owner_id is not None:
            owner = db.query(m.User).filter_by(id=task.owner_id).one()
            viewer = build_viewer_context(db, owner, job.site_id)

        connector = create_connector(_spec(content), viewer)
        try:
            connector.connect()
            record = refresh_extract(
                get_extract_store(),
                extract_key(data_source.id),
                connector,
                sql,
                mode,
                key,
            )
        finally:
            connector.close()

        if record.status == "failed":
            raise RuntimeError(record.error)

        finished = utcnow()
        now = finished
        if job.started_at is not None:
            # Claiming records the worker's clock in started_at. Carry that
            # clock forward by the elapsed run time so deadline decisions use
            # the same clock as the worker, including run_once(now=...).
            now = job.started_at + timedelta(
                seconds=monotonic() - clock_started
            )

        if task is not None:
            task.consecutive_failures = 0
            task.last_status = "success"
            task.last_run_at = now
            db.flush()

        result = {
            "status": "success",
            "mode": mode,
            "rows": record.rows,
            "rowsAdded": record.rows_added,
            "seconds": record.seconds,
            "dataSourceId": data_source.id,
            "missedDeadline": bool(job.deadline and now > job.deadline),
        }
        if result["missedDeadline"]:
            alerts.missed_deadline(db, job, finished=utcnow())
        return result
    except Exception:
        if task is not None:
            task.consecutive_failures = (task.consecutive_failures or 0) + 1
            task.last_status = "failed"
            task.last_run_at = utcnow()
            db.flush()
        raise
