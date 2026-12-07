# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for usage-event logging, filtering, and recent views."""
from datetime import datetime, timedelta

import pytest

from chartlane.server import models as m
from chartlane.server.events import list_events, log_event, recent_views


BASE = datetime(2024, 1, 2, 3, 4, 5)


def make_event(
    db,
    site_id,
    user_id,
    action="view",
    item_type="workbook",
    item_id=1,
    detail=None,
    created_at=BASE,
):
    event = log_event(
        db,
        site_id,
        user_id,
        action,
        item_type,
        item_id,
        detail=detail,
    )
    event.created_at = created_at
    db.flush()
    return event


def test_log_event_normalises_detail_and_flushes_without_commit(
    db, world, monkeypatch
):
    def unexpected_commit():
        raise AssertionError("log_event must not commit")

    monkeypatch.setattr(db, "commit", unexpected_commit)

    named = log_event(
        db,
        world.site.id,
        world.carol.id,
        "permissions",
        "workbook",
        17,
        detail="Quarterly Sales",
    )
    structured = log_event(
        db,
        world.site.id,
        world.carol.id,
        "publish",
        "workbook",
        17,
        detail={"name": "Quarterly Sales", "revision": 2},
    )
    empty = log_event(
        db,
        world.site.id,
        None,
        "view",
        "project",
        world.sales.id,
    )

    assert named.id is not None
    assert named.created_at is not None
    assert named.detail == {"name": "Quarterly Sales"}
    assert structured.detail == {"name": "Quarterly Sales", "revision": 2}
    assert empty.detail == {}
    assert empty.user_id is None
    assert db.query(m.UsageEvent).count() == 3


def test_log_event_accepts_every_action_and_item_type(db, world):
    actions = (
        "view",
        "publish",
        "download",
        "edit",
        "delete",
        "move",
        "certify",
        "permissions",
    )
    item_types = ("workbook", "datasource", "project", "user", "group", "site")

    for index, action in enumerate(actions):
        event = log_event(
            db,
            world.site.id,
            world.ada.id,
            action,
            "workbook",
            index + 1,
        )
        assert event.action == action

    for index, item_type in enumerate(item_types):
        event = log_event(
            db,
            world.site.id,
            world.ada.id,
            "view",
            item_type,
            index + 1,
        )
        assert event.item_type == item_type

    count = db.query(m.UsageEvent).count()
    with pytest.raises(ValueError, match="action"):
        log_event(
            db, world.site.id, world.ada.id, "View", "workbook", 1
        )
    with pytest.raises(ValueError, match="item_type"):
        log_event(
            db, world.site.id, world.ada.id, "view", "dashboard", 1
        )
    assert db.query(m.UsageEvent).count() == count


def test_list_events_returns_api_shape_and_newest_first(db, world):
    older = make_event(
        db,
        world.site.id,
        world.carol.id,
        action="view",
        item_type="workbook",
        item_id=11,
        detail={"name": "Older"},
        created_at=BASE,
    )
    tied_first = make_event(
        db,
        world.site.id,
        world.ada.id,
        action="publish",
        item_type="datasource",
        item_id=12,
        created_at=BASE + timedelta(hours=1),
    )
    tied_second = make_event(
        db,
        world.site.id,
        None,
        action="download",
        item_type="workbook",
        item_id=13,
        detail="Anonymous workbook",
        created_at=BASE + timedelta(hours=1),
    )
    make_event(
        db,
        world.other.id,
        world.olga.id,
        action="view",
        item_type="project",
        item_id=14,
        created_at=BASE + timedelta(hours=2),
    )

    rows = list_events(db, world.site.id)

    assert [row["id"] for row in rows] == [
        tied_second.id,
        tied_first.id,
        older.id,
    ]
    assert set(rows[0]) == {
        "id",
        "userId",
        "userName",
        "action",
        "itemType",
        "itemId",
        "detail",
        "createdAt",
    }
    assert rows[0] == {
        "id": tied_second.id,
        "userId": None,
        "userName": "",
        "action": "download",
        "itemType": "workbook",
        "itemId": 13,
        "detail": {"name": "Anonymous workbook"},
        "createdAt": (BASE + timedelta(hours=1)).isoformat(),
    }
    assert rows[1]["userId"] == world.ada.id
    assert rows[1]["userName"] == "ada"
    assert rows[2]["userName"] == "carol"


def test_list_events_filters_dates_and_paginates(db, world):
    first = make_event(
        db,
        world.site.id,
        world.carol.id,
        action="view",
        item_type="workbook",
        item_id=1,
        created_at=BASE,
    )
    second = make_event(
        db,
        world.site.id,
        world.carol.id,
        action="download",
        item_type="workbook",
        item_id=1,
        created_at=BASE + timedelta(hours=1),
    )
    third = make_event(
        db,
        world.site.id,
        world.ada.id,
        action="view",
        item_type="datasource",
        item_id=2,
        created_at=BASE + timedelta(hours=2),
    )
    fourth = make_event(
        db,
        world.site.id,
        world.carol.id,
        action="view",
        item_type="datasource",
        item_id=3,
        created_at=BASE + timedelta(hours=3),
    )

    carol_rows = list_events(db, world.site.id, user_id=world.carol.id)
    assert [row["id"] for row in carol_rows] == [
        fourth.id,
        second.id,
        first.id,
    ]

    views = list_events(db, world.site.id, action="view")
    assert [row["id"] for row in views] == [fourth.id, third.id, first.id]

    datasources = list_events(db, world.site.id, item_type="datasource")
    assert [row["id"] for row in datasources] == [fourth.id, third.id]

    combined = list_events(
        db,
        world.site.id,
        user_id=world.carol.id,
        action="view",
        item_type="workbook",
    )
    assert [row["id"] for row in combined] == [first.id]

    bounded = list_events(
        db,
        world.site.id,
        since=BASE + timedelta(hours=1),
        until=BASE + timedelta(hours=2),
    )
    assert [row["id"] for row in bounded] == [third.id, second.id]

    page = list_events(db, world.site.id, limit=2, offset=1)
    assert [row["id"] for row in page] == [third.id, second.id]
    assert list_events(db, world.site.id, offset=50) == []

    clamped_low = list_events(db, world.site.id, limit=0)
    assert [row["id"] for row in clamped_low] == [fourth.id]


def test_list_events_clamps_limit_to_500(db, world):
    db.add_all(
        [
            m.UsageEvent(
                site_id=world.site.id,
                user_id=None,
                action="view",
                item_type="workbook",
                item_id=index,
                detail={},
                created_at=BASE + timedelta(seconds=index),
            )
            for index in range(505)
        ]
    )
    db.flush()

    rows = list_events(db, world.site.id, limit=1000)

    assert len(rows) == 500
    assert rows[0]["itemId"] == 504
    assert rows[-1]["itemId"] == 5


def test_recent_views_groups_items_and_scopes_user_and_site(db, world):
    make_event(
        db,
        world.site.id,
        world.carol.id,
        item_type="workbook",
        item_id=7,
        created_at=BASE,
    )
    make_event(
        db,
        world.site.id,
        world.carol.id,
        item_type="datasource",
        item_id=7,
        created_at=BASE + timedelta(hours=1),
    )
    latest_workbook_view = BASE + timedelta(hours=3)
    make_event(
        db,
        world.site.id,
        world.carol.id,
        item_type="workbook",
        item_id=7,
        created_at=latest_workbook_view,
    )
    make_event(
        db,
        world.site.id,
        world.carol.id,
        action="edit",
        item_type="workbook",
        item_id=8,
        created_at=BASE + timedelta(hours=4),
    )
    make_event(
        db,
        world.site.id,
        world.ada.id,
        item_type="workbook",
        item_id=9,
        created_at=BASE + timedelta(hours=5),
    )
    make_event(
        db,
        world.other.id,
        world.carol.id,
        item_type="workbook",
        item_id=10,
        created_at=BASE + timedelta(hours=6),
    )

    assert recent_views(db, world.site.id, world.carol.id) == [
        ("workbook", 7, latest_workbook_view),
        ("datasource", 7, BASE + timedelta(hours=1)),
    ]
    assert recent_views(db, world.site.id, world.carol.id, limit=1) == [
        ("workbook", 7, latest_workbook_view)
    ]
    assert recent_views(db, world.site.id, world.carol.id, limit=0) == []
    assert recent_views(db, world.site.id, world.vic.id) == []
    assert recent_views(db, world.other.id, world.carol.id) == [
        ("workbook", 10, BASE + timedelta(hours=6))
    ]
