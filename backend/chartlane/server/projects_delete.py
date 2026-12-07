# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Project deletion with explicit cleanup for databases without cascades."""
from typing import Any, Dict, List

import sqlalchemy as sa
from sqlalchemy.orm import Session

from . import access, events, projects
from .models import (
    Comment,
    CustomView,
    DataSource,
    DataSourceRevision,
    Favorite,
    PermissionRule,
    Project,
    Workbook,
    WorkbookDataSource,
    WorkbookRevision,
    WorkbookView,
)


def delete_project(db: Session, cur: Any, project_id: int) -> None:
    """Delete a visible project, its nested projects, and all their content.

    The caller owns the transaction. Child rows are removed explicitly so the
    operation also works on databases where foreign-key cascades are disabled.
    """
    project = projects.get_visible(db, cur, project_id)
    projects.require_leader(db, cur, project)

    root_id = project.id
    root_name = project.name
    site_id = project.site_id

    nested = access.descendants(db, project)
    projects_by_id = {
        item.id: item for item in [project] + list(nested)
    }
    project_ids = sorted(projects_by_id)

    workbook_ids = sorted(
        row[0]
        for row in db.query(Workbook.id)
        .filter(
            Workbook.site_id == site_id,
            Workbook.project_id.in_(project_ids),
        )
        .all()
    )
    datasource_ids = sorted(
        row[0]
        for row in db.query(DataSource.id)
        .filter(
            DataSource.site_id == site_id,
            DataSource.project_id.in_(project_ids),
        )
        .all()
    )

    db.execute(
        sa.delete(Favorite).where(
            Favorite.item_type == "project",
            Favorite.item_id.in_(project_ids),
        )
    )
    if workbook_ids:
        db.execute(
            sa.delete(Favorite).where(
                Favorite.item_type == "workbook",
                Favorite.item_id.in_(workbook_ids),
            )
        )
    if datasource_ids:
        db.execute(
            sa.delete(Favorite).where(
                Favorite.item_type == "datasource",
                Favorite.item_id.in_(datasource_ids),
            )
        )

    db.execute(
        sa.delete(PermissionRule).where(
            PermissionRule.scope.in_(
                (
                    "project",
                    "default_workbook",
                    "default_datasource",
                )
            ),
            PermissionRule.target_id.in_(project_ids),
        )
    )
    if workbook_ids:
        db.execute(
            sa.delete(PermissionRule).where(
                PermissionRule.scope == "workbook",
                PermissionRule.target_id.in_(workbook_ids),
            )
        )
    if datasource_ids:
        db.execute(
            sa.delete(PermissionRule).where(
                PermissionRule.scope == "datasource",
                PermissionRule.target_id.in_(datasource_ids),
            )
        )

    if workbook_ids:
        db.execute(
            sa.delete(Comment).where(
                Comment.workbook_id.in_(workbook_ids)
            )
        )
        db.execute(
            sa.delete(CustomView).where(
                CustomView.workbook_id.in_(workbook_ids)
            )
        )

    # A removed data source can be linked to a workbook outside the deleted
    # subtree, so clean links from both sides of the association.
    link_clauses = []
    if workbook_ids:
        link_clauses.append(
            WorkbookDataSource.workbook_id.in_(workbook_ids)
        )
    if datasource_ids:
        link_clauses.append(
            WorkbookDataSource.datasource_id.in_(datasource_ids)
        )
    if link_clauses:
        db.execute(
            sa.delete(WorkbookDataSource).where(
                sa.or_(*link_clauses)
            )
        )

    if workbook_ids:
        db.execute(
            sa.delete(WorkbookView).where(
                WorkbookView.workbook_id.in_(workbook_ids)
            )
        )
        db.execute(
            sa.delete(WorkbookRevision).where(
                WorkbookRevision.workbook_id.in_(workbook_ids)
            )
        )
    if datasource_ids:
        db.execute(
            sa.delete(DataSourceRevision).where(
                DataSourceRevision.datasource_id.in_(datasource_ids)
            )
        )

    if workbook_ids:
        db.execute(
            sa.delete(Workbook).where(Workbook.id.in_(workbook_ids))
        )
    if datasource_ids:
        db.execute(
            sa.delete(DataSource).where(
                DataSource.id.in_(datasource_ids)
            )
        )

    # Group projects by their depth within the removed subtree. Deleting one
    # depth at a time, deepest first, satisfies self-referential foreign keys
    # even when ON DELETE CASCADE is unavailable.
    levels: Dict[int, List[int]] = {}
    for item in projects_by_id.values():
        depth = 0
        seen = {item.id}
        parent_id = item.parent_id
        while parent_id in projects_by_id and parent_id not in seen:
            seen.add(parent_id)
            depth += 1
            parent_id = projects_by_id[parent_id].parent_id
        levels.setdefault(depth, []).append(item.id)

    for depth in sorted(levels, reverse=True):
        ids_at_depth = sorted(levels[depth])
        db.execute(
            sa.delete(Project).where(Project.id.in_(ids_at_depth))
        )

    events.log_event(
        db,
        site_id=site_id,
        user_id=cur.user.id,
        action="delete",
        item_type="project",
        item_id=root_id,
        detail={"name": root_name},
    )
