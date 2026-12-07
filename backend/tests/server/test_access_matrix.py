# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Permission matrix, part 2: database-backed access rules (chartlane.server.access)."""
from sqlalchemy import event

from chartlane.server import access
from chartlane.server import capabilities as C
from chartlane.server.permissions import Rule

from .conftest import mkdatasource, mkproject, mkuser, mkworkbook, set_rules

ALLW = frozenset(C.WORKBOOK_CAPS)


def caps(w, user, item_type, item):
    return access.capabilities(w.db, w.p(user), item_type, item)


# ---------- principals ----------
def test_principal_roles_and_groups(world):
    w = world
    assert w.p(w.ada).site_role == "SiteAdministratorCreator"
    assert w.p(w.uma) is None                                    # Unlicensed cannot act
    assert access.principal_for(w.db, w.olga, w.site.id) is None  # member of another site only
    assert access.principal_for(w.db, w.olga, w.other.id).site_role == "Creator"
    for site in (w.site, w.other):
        sam = access.principal_for(w.db, w.sam, site.id)
        assert sam.site_role == "ServerAdministrator" and sam.server_admin
    assert w.p(w.carol).group_ids == frozenset([w.all_users.id])
    assert w.p(w.vic).group_ids == frozenset([w.all_users.id, w.analysts.id, w.finance.id])


def test_all_users_group_is_created_once(world):
    again = access.ensure_all_users_group(world.db, world.site.id)
    assert again.id == world.all_users.id and again.name == access.ALL_USERS == "All Users"


# ---------- permission source ----------
def test_permission_source(world):
    w = world
    src = lambda p: access.permission_source(w.db, p)
    assert src(w.sales) == (w.sales, False) and src(w.reports) == (w.reports, False)
    assert src(w.locked) == (w.locked, True) and src(w.locked_sub) == (w.locked, True)
    assert src(w.frozen) == (w.frozen, True)
    assert src(w.frozen_own) == (w.frozen_own, False)       # "without nested": the child is not locked


def test_project_path_and_descendants(world):
    w = world
    assert access.project_path(w.db, w.reports) == "Sales / Reports" and access.project_path(w.db, w.sales) == "Sales"
    assert [p.id for p in access.descendants(w.db, w.sales)] == [w.reports.id]
    deeper = mkproject(w.db, w.site, "Deep", w.carol, parent=w.reports)
    assert {p.id for p in access.descendants(w.db, w.sales)} == {w.reports.id, deeper.id}
    assert access.descendants(w.db, deeper) == []


# ---------- set_rules / get_rules ----------
def test_set_and_get_rules_replace_only_that_target(world):
    w = world
    wb1 = mkworkbook(w.db, w.site, w.sales, "A", w.carol)
    wb2 = mkworkbook(w.db, w.site, w.sales, "B", w.carol)
    set_rules(w.db, w.site, "workbook", wb1.id, ("user", w.vic.id, "Read"), ("group", w.analysts.id, "Filter"))
    set_rules(w.db, w.site, "workbook", wb2.id, ("user", w.vic.id, "Read"))
    assert set(access.get_rules(w.db, "workbook", wb1.id)) == {Rule("user", w.vic.id, "Read", "allow"), Rule("group", w.analysts.id, "Filter", "allow")}
    set_rules(w.db, w.site, "workbook", wb1.id, ("user", w.vic.id, "Write", "deny"))
    assert access.get_rules(w.db, "workbook", wb1.id) == [Rule("user", w.vic.id, "Write", "deny")]
    assert len(access.get_rules(w.db, "workbook", wb2.id)) == 1
    set_rules(w.db, w.site, "workbook", wb2.id, ("user", w.vic.id, "Read"), ("user", w.vic.id, "Read", "deny"))   # duplicate: the last one wins
    assert access.get_rules(w.db, "workbook", wb2.id) == [Rule("user", w.vic.id, "Read", "deny")]
    set_rules(w.db, w.site, "workbook", wb2.id)
    assert access.get_rules(w.db, "workbook", wb2.id) == []


# ---------- customisable projects ----------
def test_customisable_workbook_uses_its_own_rules_only(world):
    w = world
    wb = mkworkbook(w.db, w.site, w.sales, "Rev", w.carol)
    set_rules(w.db, w.site, "workbook", wb.id, ("group", w.analysts.id, "Read"), ("group", w.analysts.id, "Filter"))
    assert caps(w, w.erin, "workbook", wb) == {"Read", "Filter"}
    assert caps(w, w.vic, "workbook", wb) == {"Read", "Filter"}
    assert caps(w, w.pat, "workbook", wb) == frozenset()
    assert caps(w, w.carol, "workbook", wb) == ALLW           # owner
    assert caps(w, w.ada, "workbook", wb) == ALLW             # site admin
    assert caps(w, w.sam, "workbook", wb) == ALLW             # server admin
    assert w.p(w.uma) is None
    # project-level rules do not leak into the workbook
    set_rules(w.db, w.site, "project", w.sales.id, ("group", w.all_users.id, "Read"), ("group", w.all_users.id, "Write"))
    assert caps(w, w.pat, "workbook", wb) == frozenset()
    assert caps(w, w.pat, "project", w.sales) == {"Read", "Write"}


def test_default_template_is_copied_into_item_rules(world):
    w = world
    set_rules(w.db, w.site, "default_workbook", w.sales.id, ("group", w.analysts.id, "Read"), ("user", w.pat.id, "Write", "deny"))
    wb = mkworkbook(w.db, w.site, w.sales, "T", w.carol)
    access.copy_default_rules(w.db, w.sales, "workbook", wb)
    assert set(access.get_rules(w.db, "workbook", wb.id)) == {Rule("group", w.analysts.id, "Read", "allow"), Rule("user", w.pat.id, "Write", "deny")}
    ds = mkdatasource(w.db, w.site, w.sales, "DS", w.carol)
    set_rules(w.db, w.site, "default_datasource", w.sales.id, ("group", w.finance.id, "Connect"))
    access.copy_default_rules(w.db, w.sales, "datasource", ds)
    assert access.get_rules(w.db, "datasource", ds.id) == [Rule("group", w.finance.id, "Connect", "allow")]


def test_deny_and_user_override_on_item(world):
    w = world
    wb = mkworkbook(w.db, w.site, w.sales, "D", w.carol)
    set_rules(w.db, w.site, "workbook", wb.id, ("group", w.all_users.id, "Read"), ("group", w.analysts.id, "Read", "deny"))
    assert caps(w, w.pat, "workbook", wb) == {"Read"}
    assert caps(w, w.erin, "workbook", wb) == frozenset()
    assert caps(w, w.vic, "workbook", wb) == frozenset()
    set_rules(w.db, w.site, "workbook", wb.id, ("group", w.all_users.id, "Read"), ("group", w.analysts.id, "Read", "deny"), ("user", w.vic.id, "Read"))
    assert caps(w, w.vic, "workbook", wb) == {"Read"} and caps(w, w.erin, "workbook", wb) == frozenset()


def test_datasource_rules(world):
    w = world
    ds = mkdatasource(w.db, w.site, w.sales, "Sales DS", w.carol)
    set_rules(w.db, w.site, "datasource", ds.id, ("group", w.all_users.id, "Read"), ("group", w.all_users.id, "Connect"), ("user", w.lee.id, "Write"))
    assert caps(w, w.erin, "datasource", ds) == {"Read", "Connect"}
    assert caps(w, w.vic, "datasource", ds) == {"Read"}               # viewers cannot connect
    assert caps(w, w.lee, "datasource", ds) == {"Read", "Connect", "Write"}
    assert caps(w, w.carol, "datasource", ds) == frozenset(C.DATASOURCE_CAPS)


# ---------- locked projects ----------
def test_locked_project_uses_root_template_not_item_rules(world):
    w = world
    wb = mkworkbook(w.db, w.site, w.locked_sub, "L", w.carol)
    set_rules(w.db, w.site, "workbook", wb.id, ("group", w.analysts.id, "Read"))                 # stored but ignored
    set_rules(w.db, w.site, "default_workbook", w.locked_sub.id, ("group", w.all_users.id, "Read"))  # nested template ignored
    set_rules(w.db, w.site, "default_workbook", w.locked.id, ("group", w.finance.id, "Read"), ("group", w.finance.id, "Filter"))
    assert caps(w, w.erin, "workbook", wb) == frozenset()            # analysts only: not in the template
    assert caps(w, w.pat, "workbook", wb) == {"Read", "Filter"}       # finance
    assert caps(w, w.vic, "workbook", wb) == {"Read", "Filter"}
    assert set(access.item_rules(w.db, "workbook", wb)) == set(access.get_rules(w.db, "default_workbook", w.locked.id))


def test_locked_owner_and_admin(world):
    w = world
    wb = mkworkbook(w.db, w.site, w.locked, "L2", w.carol)
    assert caps(w, w.carol, "workbook", wb) == ALLW - {"ChangePermissions"}
    assert caps(w, w.ada, "workbook", wb) == ALLW
    ds = mkdatasource(w.db, w.site, w.locked, "LDS", w.carol)
    assert "ChangePermissions" not in caps(w, w.carol, "datasource", ds)
    assert "ChangePermissions" in caps(w, w.ada, "datasource", ds)


def test_locked_project_rules_come_from_root(world):
    w = world
    set_rules(w.db, w.site, "project", w.locked.id, ("group", w.all_users.id, "Read"))
    set_rules(w.db, w.site, "project", w.locked_sub.id, ("group", w.all_users.id, "Write"), ("group", w.all_users.id, "Read"))   # ignored
    assert caps(w, w.pat, "project", w.locked_sub) == {"Read"}
    assert set(access.project_rules(w.db, w.locked_sub)) == set(access.get_rules(w.db, "project", w.locked.id))


def test_locked_without_nested_does_not_reach_children(world):
    w = world
    set_rules(w.db, w.site, "default_workbook", w.frozen.id, ("group", w.all_users.id, "Read"))
    wb_in = mkworkbook(w.db, w.site, w.frozen, "In", w.carol)
    wb_child = mkworkbook(w.db, w.site, w.frozen_own, "Child", w.carol)
    set_rules(w.db, w.site, "workbook", wb_child.id, ("group", w.finance.id, "Read"))
    assert caps(w, w.erin, "workbook", wb_in) == {"Read"}
    assert caps(w, w.erin, "workbook", wb_child) == frozenset()       # the child keeps its own rules
    assert caps(w, w.pat, "workbook", wb_child) == {"Read"}


# ---------- project capabilities and leaders ----------
def test_project_capabilities(world):
    w = world
    set_rules(w.db, w.site, "project", w.sales.id, ("group", w.finance.id, "Read"), ("group", w.finance.id, "Write"))
    assert caps(w, w.pat, "project", w.sales) == {"Read", "Write"}
    assert caps(w, w.lee, "project", w.sales) == {"Read", "Write"}
    assert caps(w, w.vic, "project", w.sales) == {"Read"}              # viewer ceiling
    assert caps(w, w.erin, "project", w.sales) == frozenset()
    assert caps(w, w.carol, "project", w.sales) == frozenset(C.PROJECT_CAPS)   # project owner
    assert caps(w, w.ada, "project", w.sales) == frozenset(C.PROJECT_CAPS)


def test_leader_leads_nested_projects_and_content(world):
    w = world
    set_rules(w.db, w.site, "project", w.sales.id, ("user", w.lee.id, "ProjectLeader"))
    assert access.is_leader(w.db, w.p(w.lee), w.sales) and access.is_leader(w.db, w.p(w.lee), w.reports)
    assert not access.is_leader(w.db, w.p(w.lee), w.locked) and not access.is_leader(w.db, w.p(w.pat), w.sales)
    wb = mkworkbook(w.db, w.site, w.reports, "Lead", w.carol)
    set_rules(w.db, w.site, "workbook", wb.id, ("user", w.lee.id, "Read", "deny"))
    assert caps(w, w.lee, "workbook", wb) == ALLW                      # leader beats deny
    assert caps(w, w.lee, "project", w.reports) == frozenset(C.PROJECT_CAPS)


def test_leader_does_not_lead_the_parent(world):
    w = world
    set_rules(w.db, w.site, "project", w.reports.id, ("user", w.lee.id, "ProjectLeader"))
    assert access.is_leader(w.db, w.p(w.lee), w.reports) and not access.is_leader(w.db, w.p(w.lee), w.sales)


def test_leader_through_group_and_role_limits(world):
    w = world
    set_rules(w.db, w.site, "project", w.sales.id, ("group", w.finance.id, "ProjectLeader"))
    assert access.is_leader(w.db, w.p(w.pat), w.sales)                  # ExplorerCanPublish
    assert access.is_leader(w.db, w.p(w.lee), w.sales)
    assert not access.is_leader(w.db, w.p(w.vic), w.sales)              # Viewers never lead
    wb = mkworkbook(w.db, w.site, w.sales, "G", w.carol)
    assert caps(w, w.pat, "workbook", wb) == ALLW
    assert caps(w, w.vic, "workbook", wb) == frozenset()


def test_leader_in_locked_project_can_change_permissions(world):
    w = world
    set_rules(w.db, w.site, "project", w.locked.id, ("user", w.lee.id, "ProjectLeader"))
    wb = mkworkbook(w.db, w.site, w.locked_sub, "LL", w.carol)
    assert access.is_leader(w.db, w.p(w.lee), w.locked_sub)
    assert caps(w, w.lee, "workbook", wb) == ALLW


def test_unlicensed_and_foreign_site_have_no_principal(world):
    w = world
    wb = mkworkbook(w.db, w.site, w.sales, "X", w.carol)
    assert w.p(w.uma) is None and access.principal_for(w.db, w.olga, w.site.id) is None


# ---------- publishing ----------
def test_can_publish_into(world):
    w = world
    can = lambda u, proj: access.can_publish_into(w.db, w.p(u), proj)
    assert can(w.carol, w.sales) and can(w.ada, w.sales) and can(w.sam, w.sales)   # owner, admins
    assert not can(w.lee, w.sales) and not can(w.pat, w.sales)                      # no rule yet
    set_rules(w.db, w.site, "project", w.sales.id, ("group", w.finance.id, "Read"), ("group", w.finance.id, "Write"),
              ("group", w.analysts.id, "Read"), ("group", w.analysts.id, "Write"))
    assert can(w.lee, w.sales) and can(w.pat, w.sales)
    assert not can(w.erin, w.sales)       # Explorer cannot publish even with Write
    assert not can(w.vic, w.sales)
    set_rules(w.db, w.site, "project", w.sales.id, ("user", w.lee.id, "ProjectLeader"))
    assert can(w.lee, w.reports) and not can(w.pat, w.sales)


# ---------- visibility ----------
def test_visible_projects_and_readable_ids(world):
    w = world
    assert access.visible_project_ids(w.db, w.p(w.vic)) == set()
    assert access.visible_project_ids(w.db, w.p(w.ada)) == {w.sales.id, w.reports.id, w.locked.id, w.locked_sub.id, w.frozen.id, w.frozen_own.id}
    wb = mkworkbook(w.db, w.site, w.reports, "V", w.carol)
    set_rules(w.db, w.site, "workbook", wb.id, ("group", w.analysts.id, "Read"))
    # content in a project makes the project and its ancestors visible
    assert access.visible_project_ids(w.db, w.p(w.vic)) == {w.reports.id, w.sales.id}
    assert access.visible_project_ids(w.db, w.p(w.pat)) == set()
    set_rules(w.db, w.site, "project", w.locked.id, ("group", w.finance.id, "Read"))
    assert w.locked.id in access.visible_project_ids(w.db, w.p(w.pat)) and w.locked_sub.id in access.visible_project_ids(w.db, w.p(w.pat))
    assert access.readable_ids(w.db, w.p(w.vic), "workbook") == {wb.id}
    assert access.readable_ids(w.db, w.p(w.pat), "workbook") == set()
    assert access.readable_ids(w.db, w.p(w.ada), "workbook") == {wb.id}
    assert access.readable_ids(w.db, w.p(w.vic), "datasource") == set()


def test_cross_site_isolation(world):
    w = world
    p_other = mkproject(w.db, w.other, "Theirs", w.olga)
    wb_other = mkworkbook(w.db, w.other, p_other, "Secret", w.olga)
    assert caps(w, w.ada, "workbook", wb_other) == frozenset()           # site admin of ANOTHER site
    assert wb_other.id not in access.readable_ids(w.db, w.p(w.ada), "workbook")
    assert p_other.id not in access.visible_project_ids(w.db, w.p(w.ada))
    assert caps(w, w.sam, "workbook", wb_other) == frozenset()           # principal is per site: sam's principal here is for `site`
    sam_other = access.principal_for(w.db, w.sam, w.other.id)
    assert access.capabilities(w.db, sam_other, "workbook", wb_other) == ALLW


def test_readable_ids_uses_constant_number_of_queries(world):
    w = world
    for i in range(60):
        wb = mkworkbook(w.db, w.site, w.reports if i % 2 else w.locked_sub, "W%d" % i, w.carol)
        set_rules(w.db, w.site, "workbook", wb.id, ("group", w.analysts.id, "Read"))
    set_rules(w.db, w.site, "default_workbook", w.locked.id, ("group", w.analysts.id, "Read"))
    principal = w.p(w.vic)
    w.db.commit()
    counter = {"n": 0}
    engine = w.db.get_bind()
    listener = lambda *a, **k: counter.__setitem__("n", counter["n"] + 1)
    event.listen(engine, "before_cursor_execute", listener)
    try:
        ids = access.readable_ids(w.db, principal, "workbook")
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert len(ids) == 60
    assert counter["n"] <= 12, counter["n"]
