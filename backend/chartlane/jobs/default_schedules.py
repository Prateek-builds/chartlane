# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The schedules every site starts with (like Tableau's defaults), seeded once."""
from typing import Any, List

from sqlalchemy.orm import Session

from chartlane.jobs.models import Schedule
from chartlane.jobs.scheduler import create_schedule

SEED_MARKER = "defaultSchedulesSeeded"

DEFAULTS: List[dict] = [
    {"name": "Hourly", "frequency": "hourly", "minute": 0, "interval_hours": 1},
    {"name": "Daily (6 am)", "frequency": "daily", "time_of_day": "06:00"},
    {"name": "Weekly (Monday 6 am)", "frequency": "weekly", "time_of_day": "06:00", "weekdays": [0]},
    {"name": "Weekday mornings", "frequency": "weekly", "time_of_day": "06:00", "weekdays": [0, 1, 2, 3, 4]},
]


def seed_default_schedules(db: Session, site: Any) -> int:
    """Create the default schedules of a site once: only when the site has no schedule and was never seeded.

    The marker lives in the site's settings, so schedules an administrator deletes later do not come back. Flushes only.
    Returns the number of schedules created.
    """
    settings = dict(site.settings or {})
    if settings.get(SEED_MARKER):
        return 0
    created = 0
    if db.query(Schedule).filter(Schedule.site_id == site.id).count() == 0:
        for spec in DEFAULTS:
            create_schedule(db, site.id, **spec)
            created += 1
    settings[SEED_MARKER] = True
    site.settings = settings
    db.flush()
    return created
