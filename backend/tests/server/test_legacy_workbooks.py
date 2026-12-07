# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for the legacy name-based workbook services."""
from types import SimpleNamespace

import pytest

from chartlane.server import access
from chartlane.server import models as m
from chartlane.server.errors import BadInput, NotFound
from chartlane.server.legacy_workbooks import (
    delete as delete_workbook,
    get_content,
    list_workbooks,
    put_content,
)
from chartlane.server.permissions import Rule


def _cur(world, user):
    return SimpleNamespace(
        principal=world.p(user),
        site=world.site,
        user=user,
    )


def _content(name, sheet_names=("Sheet 1",)):
    return {
        "chartlane": "0.1",
        "name": name,
        "datasources": [],
        "sheets": {
            sheet_name: {"marks": {"type": "bar"}}
            for sheet_name in sheet_names
        },
        "dashboards": {},
        "order": list(sheet_names),
    }


def _make_workbook(db, site, project, name, owner, content=None):
    stored_content = content if content is not None else _content(name)
    workbook = m.Workbook(
        site_id=site.id,
        project_id=project.id,
        name=name,
        owner_id=owner.id,
        current_revision=1,
        tags=[],
        size=10,
    )
    db.add(workbook)
    db.flush()
    db.add(
        m.WorkbookRevision(
            workbook_id=workbook.id,
            number=1,
            content=stored_content,
            publisher_id=owner.id,
            size=10,
            comment="",
        )
    )
    db.flush()
    return workbook


def _grant_read(db, world, workbook, user):
    access.set_rules(
        db,
        world.site.id,
        "workbook",
        workbook.id,
        [Rule("user", user.id, "Read", "allow")],
    )


def test_list_filters_by_read_and_describes_current_content(db, world):
    alpha_content = _content("Alpha", ("One", "Two"))
    alpha = _make_workbook(
        db,
        world.site,
        world.reports,
        "Alpha",
        world.carol,
        alpha_content,
    )
    zeta = _make_workbook(
        db,
        world.site,
        world.reports,
        "Zeta",
        world.carol,
    )

    rows = list_workbooks(db, _cur(world, world.carol))
    assert [row["name"] for row in rows] == ["Alpha", "Zeta"]
    assert rows[0] == {
        "name": "Alpha",
        "updated": alpha.updated_at.isoformat(),
        "sheets": 2,
        "id": alpha.id,
        "projectId": world.reports.id,
        "projectPath": "Sales / Reports",
    }
    assert rows[1]["sheets"] == 1
    assert rows[1]["id"] == zeta.id

    # A Viewer sees only the workbook on which Read was explicitly granted.
    _grant_read(db, world, alpha, world.vic)
    visible = list_workbooks(db, _cur(world, world.vic))
    assert [row["name"] for row in visible] == ["Alpha"]
    assert visible[0]["sheets"] == 2


def test_get_content_returns_current_content_and_requires_read(db, world):
    content = _content("Readable", ("Only sheet",))
    workbook = _make_workbook(
        db,
        world.site,
        world.sales,
        "Readable",
        world.carol,
        content,
    )

    assert get_content(db, _cur(world, world.carol), workbook) == content

    with pytest.raises(NotFound):
        get_content(db, _cur(world, world.vic), workbook)


def test_put_content_saves_a_new_revision(db, world):
    original = _content("Revisioned", ("Old sheet",))
    workbook = _make_workbook(
        db,
        world.site,
        world.sales,
        "Revisioned",
        world.carol,
        original,
    )
    updated = _content("Revisioned", ("New sheet", "Another sheet"))

    returned = put_content(
        db,
        _cur(world, world.carol),
        workbook.name,
        updated,
        workbook,
        None,
    )

    assert returned == updated
    assert workbook.current_revision == 2
    revisions = (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == workbook.id)
        .order_by(m.WorkbookRevision.number)
        .all()
    )
    assert [revision.number for revision in revisions] == [1, 2]
    assert revisions[0].content == original
    assert revisions[1].content == updated
    assert get_content(db, _cur(world, world.carol), workbook) == updated


def test_put_content_publishes_new_and_requires_project(db, world):
    cur = _cur(world, world.carol)
    content = _content("Fresh", ("Sheet A",))

    with pytest.raises(BadInput) as error:
        put_content(db, cur, "Fresh", content, None, None)
    assert error.value.detail == "projectId is required to save a new workbook"

    returned = put_content(
        db,
        cur,
        "Fresh",
        content,
        None,
        world.reports.id,
    )
    assert returned == content

    workbook = (
        db.query(m.Workbook)
        .filter_by(
            site_id=world.site.id,
            project_id=world.reports.id,
            name="Fresh",
        )
        .one()
    )
    assert workbook.owner_id == world.carol.id
    assert workbook.current_revision == 1
    assert get_content(db, cur, workbook) == content


def test_delete_removes_workbook_and_revisions(db, world):
    workbook = _make_workbook(
        db,
        world.site,
        world.sales,
        "Disposable",
        world.carol,
    )
    workbook_id = workbook.id

    delete_workbook(db, _cur(world, world.carol), workbook)

    assert (
        db.query(m.Workbook)
        .filter(m.Workbook.id == workbook_id)
        .one_or_none()
        is None
    )
    assert (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == workbook_id)
        .count()
        == 0
    )
