# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Job handler for retention maintenance."""
from typing import Dict

from sqlalchemy.orm import Session

from chartlane.jobs import maintenance
from chartlane.jobs.handlers import register
from chartlane.jobs.models import JobRow


@register("purge")
def run_purge(db: Session, job: JobRow) -> Dict[str, int]:
    """Run the retention purge and return its deletion counts."""
    return maintenance.purge_old(db)
