# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Explicitly backfill workbook thumbnail jobs.

This backfill is independent of the automatic thumbnail setting. A worker with
Node + Chromium must run to render the queued thumbnails.
"""
import argparse
from typing import Optional, Sequence

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.jobs import queue
from chartlane.jobs.models import Thumbnail
from chartlane.server.bootstrap import get_session_factory
from chartlane.server.models import Workbook


def enqueue_missing(
    db: Session,
    site_id: Optional[int] = None,
    force: bool = False,
) -> int:
    """Queue thumbnails for missing or stale workbook revisions.

    Unless ``force`` is true, only workbooks without a thumbnail or whose
    thumbnail revision differs from their current revision are considered.
    Active jobs with the same revision-specific dedupe key are not counted.
    The session is flushed but never committed.
    """
    statement = sa.select(Workbook).outerjoin(
        Thumbnail, Thumbnail.workbook_id == Workbook.id
    )
    if site_id is not None:
        statement = statement.where(Workbook.site_id == site_id)
    if not force:
        statement = statement.where(
            sa.or_(
                Thumbnail.id.is_(None),
                Thumbnail.revision != Workbook.current_revision,
            )
        )
    statement = statement.order_by(Workbook.id.asc())

    enqueued = 0
    for workbook in db.scalars(statement):
        revision = workbook.current_revision
        job = queue.enqueue(
            db,
            "thumbnail",
            payload={"workbookId": workbook.id, "revision": revision},
            site_id=workbook.site_id,
            dedupe_key="thumb:%d:%d" % (workbook.id, revision),
            priority=-1,
        )
        if job is not None:
            enqueued += 1

    db.flush()
    return enqueued


def main(argv: Optional[Sequence[str]] = None) -> None:
    """Run the explicit thumbnail backfill from the command line."""
    parser = argparse.ArgumentParser(
        description="Queue jobs for missing or stale workbook thumbnails."
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="queue every workbook, even when its thumbnail is current",
    )
    parser.add_argument(
        "--site-id",
        type=int,
        metavar="N",
        default=None,
        help="limit the backfill to one site",
    )
    args = parser.parse_args(argv)

    session_factory = get_session_factory()
    with session_factory() as db:
        enqueued = enqueue_missing(
            db,
            site_id=args.site_id,
            force=args.force,
        )
        db.commit()

    print("queued %d thumbnail jobs" % enqueued)


if __name__ == "__main__":
    main()
