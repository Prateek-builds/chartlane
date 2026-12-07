# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for publishing, revisions, default rules, and workbook links."""
from types import SimpleNamespace

import pytest

from chartlane.server import access
from chartlane.server import models as m
from chartlane.server.content_common import KINDS, json_size
from chartlane.server.content_publish import (
    publish,
    restore_revision,
    save_content,
    sync_links,
)
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound
from chartlane.server.permissions import Rule


def cur_for(world, user):
    principal = world.p(user)
    assert principal is not None
    return SimpleNamespace(
        principal=principal,
        site=world.site,
        user=user,
    )


def workbook_content(
    name="Book",
    sheets=("Sheet 1",),
    dashboards=(),
    datasources=None,
):
    return {
        "chartlane": "0.1",
        "name": name,
        "datasources": list(datasources or []),
        "sheets": {
            sheet: {"marks": {"type": "bar"}}
            for sheet in sheets
        },
        "dashboards": {
            dashboard: {"zones": []}
            for dashboard in dashboards
        },
        "order": list(sheets) + list(dashboards),
    }


def publish_body(project, name, content, **extra):
    body = {
        "name": name,
        "projectId": project.id,
        "content": content,
    }
    body.update(extra)
    return body


def make_datasource(db, world, name, project=None, owner=None):
    if project is None:
        project = world.sales
    if owner is None:
        owner = world.carol

    datasource = m.DataSource(
        site_id=world.site.id,
        project_id=project.id,
        name=name,
        owner_id=owner.id,
        current_revision=1,
        tags=[],
        size=10,
    )
    db.add(datasource)
    db.flush()
    db.add(
        m.DataSourceRevision(
            datasource_id=datasource.id,
            number=1,
            content={"name": name},
            publisher_id=owner.id,
            size=10,
            comment="",
        )
    )
    db.flush()
    return datasource


def set_rules(db, world, scope, target_id, *entries):
    rules = []
    for entry in entries:
        mode = entry[3] if len(entry) > 3 else "allow"
        rules.append(Rule(entry[0], entry[1], entry[2], mode))
    access.set_rules(db, world.site.id, scope, target_id, rules)


def linked_datasource_ids(db, workbook_id):
    rows = (
        db.query(m.WorkbookDataSource.datasource_id)
        .filter(m.WorkbookDataSource.workbook_id == workbook_id)
        .all()
    )
    return {row[0] for row in rows}


def test_publish_new_workbook_creates_revision_views_and_event(db, world):
    cur = cur_for(world, world.carol)
    content = workbook_content(
        name="Quarterly",
        sheets=("Sheet 1", "Sheet 2"),
        dashboards=("Overview",),
    )

    item, created = publish(
        db,
        cur,
        KINDS["workbook"],
        publish_body(
            world.sales,
            "  Quarterly  ",
            content,
            description="Quarterly sales",
            tags=["sales", "sales", " daily "],
            comment="first version",
        ),
    )

    assert created is True
    assert item.id is not None
    assert item.name == "Quarterly"
    assert item.site_id == world.site.id
    assert item.project_id == world.sales.id
    assert item.owner_id == world.carol.id
    assert item.description == "Quarterly sales"
    assert item.tags == ["sales", "daily"]
    assert item.current_revision == 1
    assert item.size == json_size(content)
    assert item.updated_at is not None

    revision = (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == item.id)
        .one()
    )
    assert revision.number == 1
    assert revision.content == content
    assert revision.publisher_id == world.carol.id
    assert revision.size == json_size(content)
    assert revision.comment == "first version"

    views = (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == item.id)
        .order_by(m.WorkbookView.position)
        .all()
    )
    assert [
        (view.name, view.kind, view.position)
        for view in views
    ] == [
        ("Sheet 1", "sheet", 0),
        ("Sheet 2", "sheet", 1),
        ("Overview", "dashboard", 2),
    ]

    event = (
        db.query(m.UsageEvent)
        .filter(
            m.UsageEvent.action == "publish",
            m.UsageEvent.item_type == "workbook",
            m.UsageEvent.item_id == item.id,
        )
        .one()
    )
    assert event.site_id == world.site.id
    assert event.user_id == world.carol.id
    assert event.detail == {"name": "Quarterly"}


def test_publish_duplicate_name_is_case_insensitive_conflict(db, world):
    cur = cur_for(world, world.carol)
    first, created = publish(
        db,
        cur,
        KINDS["workbook"],
        publish_body(
            world.reports,
            "Sales Book",
            workbook_content(),
        ),
    )
    assert created is True

    with pytest.raises(Conflict) as caught:
        publish(
            db,
            cur,
            KINDS["workbook"],
            publish_body(
                world.reports,
                "sales book",
                workbook_content(name="Different"),
            ),
        )

    assert caught.value.detail == "already exists"
    assert first.current_revision == 1
    assert (
        db.query(m.Workbook)
        .filter(m.Workbook.project_id == world.reports.id)
        .count()
        == 1
    )
    assert (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == first.id)
        .count()
        == 1
    )


def test_publish_overwrite_preserves_owner_and_unspecified_metadata(db, world):
    carol_cur = cur_for(world, world.carol)
    first, _ = publish(
        db,
        carol_cur,
        KINDS["workbook"],
        publish_body(
            world.sales,
            "Sales Book",
            workbook_content(name="First"),
            description="original description",
            tags=["original"],
        ),
    )

    ada_cur = cur_for(world, world.ada)
    second_content = workbook_content(name="Second", sheets=("Second",))
    same, created = publish(
        db,
        ada_cur,
        KINDS["workbook"],
        publish_body(
            world.sales,
            "sales book",
            second_content,
            overwrite=True,
            comment="second version",
        ),
    )

    assert created is False
    assert same.id == first.id
    assert same.owner_id == world.carol.id
    assert same.description == "original description"
    assert same.tags == ["original"]
    assert same.current_revision == 2

    second_revision = (
        db.query(m.WorkbookRevision)
        .filter(
            m.WorkbookRevision.workbook_id == same.id,
            m.WorkbookRevision.number == 2,
        )
        .one()
    )
    assert second_revision.content == second_content
    assert second_revision.publisher_id == world.ada.id
    assert second_revision.comment == "second version"

    same, created = publish(
        db,
        ada_cur,
        KINDS["workbook"],
        publish_body(
            world.sales,
            "Sales Book",
            workbook_content(name="Third", sheets=("Third",)),
            overwrite=True,
            description="new description",
            tags=["new", "curated"],
        ),
    )

    assert created is False
    assert same.current_revision == 3
    assert same.description == "new description"
    assert same.tags == ["new", "curated"]
    assert same.owner_id == world.carol.id
    assert (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == same.id)
        .count()
        == 3
    )


def test_publish_datasource_connection_type_and_certification(db, world):
    carol_cur = cur_for(world, world.carol)
    item, created = publish(
        db,
        carol_cur,
        KINDS["datasource"],
        publish_body(
            world.sales,
            "Warehouse",
            {"name": "Warehouse", "version": 1},
            description="old description",
            tags=["old"],
            connectionType="postgres",
        ),
    )

    assert created is True
    assert item.current_revision == 1
    assert item.connection_type == "postgres"
    assert item.owner_id == world.carol.id

    item.certified = True
    item.certified_by_id = world.ada.id
    item.certification_note = "Approved"
    db.flush()

    ada_cur = cur_for(world, world.ada)
    same, created = publish(
        db,
        ada_cur,
        KINDS["datasource"],
        publish_body(
            world.sales,
            "warehouse",
            {"name": "Warehouse", "version": 2},
            overwrite=True,
            connectionType="duckdb",
            comment="new connection",
        ),
    )

    assert created is False
    assert same.id == item.id
    assert same.current_revision == 2
    assert same.owner_id == world.carol.id
    assert same.description == "old description"
    assert same.tags == ["old"]
    assert same.connection_type == "duckdb"
    assert same.certified is True
    assert same.certified_by_id == world.ada.id
    assert same.certification_note == "Approved"

    revision = (
        db.query(m.DataSourceRevision)
        .filter(
            m.DataSourceRevision.datasource_id == same.id,
            m.DataSourceRevision.number == 2,
        )
        .one()
    )
    assert revision.content == {"name": "Warehouse", "version": 2}
    assert revision.publisher_id == world.ada.id
    assert revision.comment == "new connection"


def test_publish_into_visible_project_without_write_is_forbidden(db, world):
    set_rules(
        db,
        world,
        "project",
        world.sales.id,
        ("user", world.pat.id, "Read"),
    )
    cur = cur_for(world, world.pat)

    assert world.sales.id in access.visible_project_ids(db, cur.principal)

    with pytest.raises(Forbidden) as caught:
        publish(
            db,
            cur,
            KINDS["workbook"],
            publish_body(
                world.sales,
                "Not Allowed",
                workbook_content(),
            ),
        )

    assert caught.value.detail == "cannot publish here"
    assert db.query(m.Workbook).count() == 0


def test_publish_overwrite_requires_write_on_existing_item(db, world):
    set_rules(
        db,
        world,
        "project",
        world.sales.id,
        ("user", world.pat.id, "Read"),
        ("user", world.pat.id, "Write"),
    )
    carol_cur = cur_for(world, world.carol)
    item, _ = publish(
        db,
        carol_cur,
        KINDS["workbook"],
        publish_body(
            world.sales,
            "Existing",
            workbook_content(),
        ),
    )
    set_rules(
        db,
        world,
        "workbook",
        item.id,
        ("user", world.pat.id, "Read"),
    )

    pat_cur = cur_for(world, world.pat)
    assert access.can_publish_into(db, pat_cur.principal, world.sales)
    assert "Write" not in access.capabilities(
        db, pat_cur.principal, "workbook", item
    )

    with pytest.raises(Forbidden) as caught:
        publish(
            db,
            pat_cur,
            KINDS["workbook"],
            publish_body(
                world.sales,
                "existing",
                workbook_content(name="Changed"),
                overwrite=True,
            ),
        )

    assert caught.value.detail == "not allowed"
    assert item.current_revision == 1


def test_publish_copies_project_default_template_rules(db, world):
    set_rules(
        db,
        world,
        "default_workbook",
        world.sales.id,
        ("user", world.lee.id, "Read"),
        ("group", world.analysts.id, "Write", "deny"),
    )

    item, created = publish(
        db,
        cur_for(world, world.carol),
        KINDS["workbook"],
        publish_body(
            world.sales,
            "Templated",
            workbook_content(),
        ),
    )

    assert created is True
    copied = {
        (
            rule.grantee_type,
            rule.grantee_id,
            rule.capability,
            rule.mode,
        )
        for rule in access.get_rules(db, "workbook", item.id)
    }
    assert copied == {
        ("user", world.lee.id, "Read", "allow"),
        ("group", world.analysts.id, "Write", "deny"),
    }

    template = {
        (
            rule.grantee_type,
            rule.grantee_id,
            rule.capability,
            rule.mode,
        )
        for rule in access.get_rules(
            db, "default_workbook", world.sales.id
        )
    }
    assert template == copied


def test_save_content_and_restore_revision(db, world):
    cur = cur_for(world, world.carol)
    original = workbook_content(name="Original", sheets=("Original",))
    item, _ = publish(
        db,
        cur,
        KINDS["workbook"],
        publish_body(world.sales, "Revisioned", original),
    )

    edited = workbook_content(
        name="Edited",
        sheets=("Second", "Third"),
        dashboards=("Dashboard",),
    )
    returned = save_content(
        db,
        cur,
        KINDS["workbook"],
        item.id,
        edited,
        comment="edit",
    )

    assert returned.id == item.id
    assert item.current_revision == 2
    assert item.size == json_size(edited)
    second_revision = (
        db.query(m.WorkbookRevision)
        .filter(
            m.WorkbookRevision.workbook_id == item.id,
            m.WorkbookRevision.number == 2,
        )
        .one()
    )
    assert second_revision.content == edited
    assert second_revision.comment == "edit"

    views = (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == item.id)
        .order_by(m.WorkbookView.position)
        .all()
    )
    assert [view.name for view in views] == [
        "Second",
        "Third",
        "Dashboard",
    ]

    restored = restore_revision(
        db,
        cur,
        KINDS["workbook"],
        item.id,
        1,
    )

    assert restored.id == item.id
    assert item.current_revision == 3
    assert item.size == json_size(original)
    third_revision = (
        db.query(m.WorkbookRevision)
        .filter(
            m.WorkbookRevision.workbook_id == item.id,
            m.WorkbookRevision.number == 3,
        )
        .one()
    )
    assert third_revision.content == original
    assert third_revision.publisher_id == world.carol.id
    assert third_revision.comment == "Restored revision 1"

    views = (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == item.id)
        .order_by(m.WorkbookView.position)
        .all()
    )
    assert [(view.name, view.kind) for view in views] == [
        ("Original", "sheet")
    ]

    with pytest.raises(NotFound):
        restore_revision(
            db,
            cur,
            KINDS["workbook"],
            item.id,
            99,
        )

    assert (
        db.query(m.WorkbookRevision)
        .filter(m.WorkbookRevision.workbook_id == item.id)
        .count()
        == 3
    )


def test_workbook_links_are_distinct_replaced_and_validated(db, world):
    first_ds = make_datasource(db, world, "First Data")
    second_ds = make_datasource(db, world, "Second Data")
    cur = cur_for(world, world.carol)

    content = workbook_content(
        datasources=[
            {"id": "one", "published": {"id": first_ds.id}},
            {"id": "duplicate", "published": {"id": first_ds.id}},
            {"id": "two", "published": {"id": second_ds.id}},
            {"id": "local", "name": "Local only"},
            {"id": "string", "published": {"id": str(first_ds.id)}},
            {"id": "boolean", "published": {"id": True}},
            "not an entry",
        ]
    )
    item, _ = publish(
        db,
        cur,
        KINDS["workbook"],
        publish_body(world.sales, "Linked", content),
    )

    assert linked_datasource_ids(db, item.id) == {
        first_ds.id,
        second_ds.id,
    }
    assert (
        db.query(m.WorkbookDataSource)
        .filter(m.WorkbookDataSource.workbook_id == item.id)
        .count()
        == 2
    )

    save_content(
        db,
        cur,
        KINDS["workbook"],
        item.id,
        workbook_content(
            name="Relinked",
            datasources=[
                {"id": "two", "published": {"id": second_ds.id}}
            ],
        ),
    )
    assert linked_datasource_ids(db, item.id) == {second_ds.id}

    unknown_id = max(first_ds.id, second_ds.id) + 1000
    with pytest.raises(BadInput) as caught:
        sync_links(
            db,
            cur,
            item,
            workbook_content(
                datasources=[
                    {"id": "missing", "published": {"id": unknown_id}}
                ]
            ),
        )

    assert caught.value.detail == (
        "unknown published data source %s" % unknown_id
    )
    assert linked_datasource_ids(db, item.id) == {second_ds.id}

    sync_links(db, cur, item, workbook_content(datasources=[]))
    assert linked_datasource_ids(db, item.id) == set()


def test_workbook_link_requires_connect_on_published_datasource(db, world):
    datasource = make_datasource(db, world, "Restricted Data")
    set_rules(
        db,
        world,
        "project",
        world.sales.id,
        ("user", world.pat.id, "Read"),
        ("user", world.pat.id, "Write"),
    )
    set_rules(
        db,
        world,
        "datasource",
        datasource.id,
        ("user", world.pat.id, "Read"),
    )

    cur = cur_for(world, world.pat)
    capabilities = access.capabilities(
        db, cur.principal, "datasource", datasource
    )
    assert "Read" in capabilities
    assert "Connect" not in capabilities

    with pytest.raises(Forbidden) as caught:
        publish(
            db,
            cur,
            KINDS["workbook"],
            publish_body(
                world.sales,
                "Cannot Connect",
                workbook_content(
                    datasources=[
                        {
                            "id": "restricted",
                            "published": {"id": datasource.id},
                        }
                    ]
                ),
            ),
        )

    assert caught.value.detail == (
        "no permission to connect to data source %s" % datasource.id
    )
