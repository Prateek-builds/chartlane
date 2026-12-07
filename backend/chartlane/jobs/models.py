# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SQLAlchemy models for the job queue, schedules, tasks, thumbnails and exports."""
from datetime import datetime
from typing import Any, Dict, List, Optional

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from chartlane.server.db import Base
from chartlane.server.models import utcnow


class JobRow(Base):
    __tablename__ = "job_queue"
    __table_args__ = (
        sa.Index("ix_job_queue_status_run_at", "status", "run_at"),
        sa.Index("ix_job_queue_site_created_at", "site_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[Optional[int]] = mapped_column(
        sa.Integer, sa.ForeignKey("sites.id", ondelete="CASCADE")
    )
    kind: Mapped[str] = mapped_column(sa.String(64))
    payload: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    status: Mapped[str] = mapped_column(sa.String(16), default="queued")
    priority: Mapped[int] = mapped_column(sa.Integer, default=0)
    run_at: Mapped[datetime] = mapped_column(sa.DateTime)
    deadline: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    attempts: Mapped[int] = mapped_column(sa.Integer, default=0)
    max_attempts: Mapped[int] = mapped_column(sa.Integer, default=3)
    locked_by: Mapped[Optional[str]] = mapped_column(sa.String(128))
    locked_until: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    started_at: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    finished_at: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    error: Mapped[Optional[str]] = mapped_column(sa.Text)
    result: Mapped[Optional[Dict[str, Any]]] = mapped_column(sa.JSON)
    schedule_id: Mapped[Optional[int]] = mapped_column(sa.Integer)
    task_id: Mapped[Optional[int]] = mapped_column(sa.Integer)
    dedupe_key: Mapped[Optional[str]] = mapped_column(sa.String(200))


class Schedule(Base):
    __tablename__ = "schedules"
    __table_args__ = (
        sa.UniqueConstraint("site_id", "name", name="uq_schedules_site_name"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("sites.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    frequency: Mapped[str] = mapped_column(sa.String(16))
    timezone: Mapped[str] = mapped_column(sa.String(64), default="UTC")
    time_of_day: Mapped[str] = mapped_column(sa.String(5), default="00:00")
    minute: Mapped[int] = mapped_column(sa.Integer, default=0)
    interval_hours: Mapped[int] = mapped_column(sa.Integer, default=1)
    weekdays: Mapped[List[int]] = mapped_column(sa.JSON, default=list)
    day_of_month: Mapped[int] = mapped_column(sa.Integer, default=1)
    deadline_utc: Mapped[Optional[str]] = mapped_column(sa.String(5))
    enabled: Mapped[bool] = mapped_column(sa.Boolean, default=True)
    next_run_at: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    last_run_at: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    created_by: Mapped[Optional[int]] = mapped_column(sa.Integer)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("sites.id", ondelete="CASCADE")
    )
    schedule_id: Mapped[Optional[int]] = mapped_column(
        sa.Integer, sa.ForeignKey("schedules.id")
    )
    kind: Mapped[str] = mapped_column(sa.String(32))
    target_type: Mapped[str] = mapped_column(sa.String(32))
    target_id: Mapped[int] = mapped_column(sa.Integer)
    params: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    owner_id: Mapped[Optional[int]] = mapped_column(sa.Integer)
    enabled: Mapped[bool] = mapped_column(sa.Boolean, default=True)
    consecutive_failures: Mapped[int] = mapped_column(sa.Integer, default=0)
    last_status: Mapped[Optional[str]] = mapped_column(sa.String(16))
    last_run_at: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class Thumbnail(Base):
    __tablename__ = "thumbnails"
    __table_args__ = (
        sa.UniqueConstraint(
            "workbook_id", name="uq_thumbnails_workbook_id"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    workbook_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("workbooks.id", ondelete="CASCADE")
    )
    revision: Mapped[int] = mapped_column(sa.Integer)
    png: Mapped[bytes] = mapped_column(sa.LargeBinary)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class ExportResult(Base):
    __tablename__ = "export_results"
    __table_args__ = (
        sa.UniqueConstraint("job_id", name="uq_export_results_job_id"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    job_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("job_queue.id", ondelete="CASCADE")
    )
    site_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("sites.id", ondelete="CASCADE")
    )
    user_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE")
    )
    filename: Mapped[str] = mapped_column(sa.String(255))
    mimetype: Mapped[str] = mapped_column(sa.String(128))
    content: Mapped[bytes] = mapped_column(sa.LargeBinary)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
