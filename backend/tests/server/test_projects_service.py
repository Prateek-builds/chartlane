# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Service-level tests for project creation, updates, visibility and counts."""
from types import SimpleNamespace

import pytest

from chartlane.server import access
from chartlane.server import models as m
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound
from chartlane.server.permissions import Rule
from chartlane.server.projects import (
    create_project,
    get_visible,
    list_projects,
    project_dict,
    update_project,
    validate_project_name,
)


def _cur(world, user):
    principal = world.p(user)
    assert principal is not None
    return SimpleNamespace(
        principal=principal,
        site=world.site,
        user=user,
    )


def _workbook(db, world, project, name):
    workbook = m.Workbook(
        site_id=world.site.id,
        project_id=project.id,
        name=name,
        owner_id=world.carol.id,
        current_revision=1,
        tags=[],
        size=1,
    )
    db.add(workbook)
    db.flush()
    return workbook


def _datasource(db, world, project, name):
    datasource = m.DataSource(
        site_id=world.site.id,
        project_id=project.id,
        name=name,
        owner_id=world.carol.id,
        current_revision=1,
        tags=[],
        size=1,
    )
    db.add(datasource)
    db.flush()
    return datasource


def test_validate_project_name_strips_and_checks_length():
    assert validate_project_name("  Sales Reports  ") == "Sales Reports"
    assert validate_project_name("x" * 255) == "x" * 255


@pytest.mark.parametrize("value", ["", "  \t ", "x" * 256, None, 42])
def test_validate_project_name_rejects_bad_input(value):
    with pytest.raises(BadInput):
        validate_project_name(value)


def test_get_visible_hides_unknown_and_inaccessible_projects(db, world):
    viewer = _cur(world, world.vic)
    with pytest.raises(NotFound):
        get_visible(db, viewer, world.sales.id)
    with pytest.raises(NotFound):
        get_visible(db, viewer, 999999)


def test_create_top_level_requires_admin(db, world):
    with pytest.raises(Forbidden):
        create_project(db, _cur(world, world.carol), "Creator Top")

    created = create_project(
        db,
        _cur(world, world.ada),
        "  Executive  ",
        description="Executive reporting",
    )
    assert created.id is not None
    assert created.parent_id is None
    assert created.name == "Executive"
    assert created.description == "Executive reporting"
    assert created.owner_id == world.ada.id
    assert created.content_permissions == "managed_by_owner"
    assert (
        db.query(m.Project).filter(m.Project.name == "Creator Top").count()
        == 0
    )


def test_nested_create_by_leader_copies_default_templates(db, world):
    lee = _cur(world, world.lee)
    access.set_rules(
        db,
        world.site.id,
        "project",
        world.sales.id,
        [Rule("user", world.lee.id, "ProjectLeader", "allow")],
    )
    workbook_template = [
        Rule("group", world.analysts.id, "Read", "allow"),
        Rule("user", world.pat.id, "ExportXml", "allow"),
    ]
    datasource_template = [
        Rule("group", world.finance.id, "Connect", "allow"),
    ]
    access.set_rules(
        db,
        world.site.id,
        "default_workbook",
        world.sales.id,
        workbook_template,
    )
    access.set_rules(
        db,
        world.site.id,
        "default_datasource",
        world.sales.id,
        datasource_template,
    )

    child = create_project(
        db,
        lee,
        "Team Reports",
        parent_id=world.sales.id,
        description="Led by Lee",
    )
    assert child.parent_id == world.sales.id
    assert child.owner_id == world.lee.id
    assert child.description == "Led by Lee"
    assert access.get_rules(db, "project", child.id) == []
    assert (
        access.get_rules(db, "default_workbook", child.id)
        == workbook_template
    )
    assert (
        access.get_rules(db, "default_datasource", child.id)
        == datasource_template
    )


def test_nested_create_with_only_read_access_is_forbidden(db, world):
    access.set_rules(
        db,
        world.site.id,
        "project",
        world.sales.id,
        [Rule("user", world.lee.id, "Read", "allow")],
    )
    with pytest.raises(Forbidden):
        create_project(
            db,
            _cur(world, world.lee),
            "Not Allowed",
            parent_id=world.sales.id,
        )


def test_sibling_names_are_case_insensitively_unique(db, world):
    admin = _cur(world, world.ada)
    with pytest.raises(Conflict):
        create_project(db, admin, "sAlEs")
    with pytest.raises(Conflict):
        create_project(
            db,
            admin,
            "reports",
            parent_id=world.sales.id,
        )


def test_content_permissions_are_validated(db, world):
    admin = _cur(world, world.ada)
    with pytest.raises(BadInput):
        create_project(
            db,
            admin,
            "Invalid Mode",
            content_permissions="not-a-mode",
        )
    with pytest.raises(BadInput):
        update_project(
            db,
            admin,
            world.sales.id,
            {"contentPermissions": "not-a-mode"},
        )


def test_move_into_self_or_descendant_is_rejected(db, world):
    admin = _cur(world, world.ada)
    with pytest.raises(BadInput):
        update_project(
            db,
            admin,
            world.sales.id,
            {"parentId": world.sales.id},
        )
    with pytest.raises(BadInput):
        update_project(
            db,
            admin,
            world.sales.id,
            {"parentId": world.reports.id},
        )
    assert world.sales.parent_id is None


def test_move_to_top_level_requires_admin(db, world):
    with pytest.raises(Forbidden):
        update_project(
            db,
            _cur(world, world.carol),
            world.reports.id,
            {"parentId": None},
        )
    assert world.reports.parent_id == world.sales.id

    moved = update_project(
        db,
        _cur(world, world.ada),
        world.reports.id,
        {"parentId": None},
    )
    assert moved.parent_id is None


def test_update_project_owner_validation(db, world):
    admin = _cur(world, world.ada)
    invalid_owner_ids = [
        world.vic.id,
        world.uma.id,
        world.olga.id,
        999999,
    ]
    for owner_id in invalid_owner_ids:
        with pytest.raises(BadInput):
            update_project(
                db,
                admin,
                world.sales.id,
                {"ownerId": owner_id},
            )
        assert world.sales.owner_id == world.carol.id

    updated = update_project(
        db,
        admin,
        world.sales.id,
        {"ownerId": world.lee.id},
    )
    assert updated.owner_id == world.lee.id


def test_update_rename_checks_siblings_and_applies_changes(db, world):
    admin = _cur(world, world.ada)
    alpha = create_project(db, admin, "Alpha")
    beta = create_project(db, admin, "Beta")

    with pytest.raises(Conflict):
        update_project(db, admin, beta.id, {"name": " alpha "})

    updated = update_project(
        db,
        admin,
        alpha.id,
        {
            "name": " Alpha Renamed ",
            "description": "Updated description",
            "contentPermissions": "locked_to_project_without_nested",
        },
    )
    assert updated.name == "Alpha Renamed"
    assert updated.description == "Updated description"
    assert (
        updated.content_permissions
        == "locked_to_project_without_nested"
    )
    assert updated.updated_at is not None


def test_list_projects_counts_and_content_based_visibility(db, world):
    _workbook(db, world, world.sales, "Sales Direct")
    visible_report = _workbook(
        db, world, world.reports, "Visible Report"
    )
    _workbook(db, world, world.reports, "Unreadable Report")
    visible_datasource = _datasource(
        db, world, world.sales, "Visible Data"
    )

    access.set_rules(
        db,
        world.site.id,
        "workbook",
        visible_report.id,
        [Rule("user", world.vic.id, "Read", "allow")],
    )
    access.set_rules(
        db,
        world.site.id,
        "datasource",
        visible_datasource.id,
        [Rule("user", world.vic.id, "Read", "allow")],
    )

    viewer = _cur(world, world.vic)
    viewer_projects = list_projects(db, viewer)
    assert [item["path"] for item in viewer_projects] == [
        "Sales",
        "Sales / Reports",
    ]
    viewer_by_id = {item["id"]: item for item in viewer_projects}
    assert viewer_by_id[world.sales.id]["workbookCount"] == 0
    assert viewer_by_id[world.sales.id]["datasourceCount"] == 1
    assert viewer_by_id[world.reports.id]["workbookCount"] == 1
    assert viewer_by_id[world.reports.id]["datasourceCount"] == 0

    detail = project_dict(db, viewer, world.reports)
    assert detail["ownerName"] == "Carol"
    assert detail["path"] == "Sales / Reports"
    assert detail["capabilities"] == []
    assert detail["workbookCount"] == 1
    assert detail["datasourceCount"] == 0

    admin_projects = list_projects(db, _cur(world, world.ada))
    paths = [item["path"] for item in admin_projects]
    assert paths == sorted(paths)
    admin_by_id = {item["id"]: item for item in admin_projects}

    # Counts are direct children only: Reports content is not included in Sales.
    assert admin_by_id[world.sales.id]["workbookCount"] == 1
    assert admin_by_id[world.sales.id]["datasourceCount"] == 1
    assert admin_by_id[world.reports.id]["workbookCount"] == 2
    assert admin_by_id[world.reports.id]["datasourceCount"] == 0
