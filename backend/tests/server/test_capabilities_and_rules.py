# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Permission matrix, part 1: pure rule resolution (chartlane.server.capabilities / permissions)."""
import pytest

from chartlane.server import capabilities as C
from chartlane.server.permissions import Rule, effective_capabilities, resolve_rules

U, G1, G2 = 1, 10, 11
ALLW = frozenset(C.WORKBOOK_CAPS)


def R(kind, gid, cap, mode="allow"):
    return Rule(kind, gid, cap, mode)


def eff(role, rules=(), item="workbook", groups=(G1, G2), **kw):
    return effective_capabilities(item, site_role=role, user_id=U, group_ids=groups, rules=list(rules), **kw)


# ---------- role ceilings ----------
def test_capability_sets():
    assert C.PROJECT_CAPS == ("Read", "Write", "ProjectLeader")
    assert len(C.WORKBOOK_CAPS) == 14 and len(C.DATASOURCE_CAPS) == 7
    assert set(C.CAPS_BY_TYPE) == {"project", "workbook", "datasource"}
    assert C.SITE_ROLES[0] == "ServerAdministrator" and C.SITE_ROLES[-1] == "Unlicensed" and len(C.SITE_ROLES) == 8


@pytest.mark.parametrize("role", ["Creator", "ExplorerCanPublish", "SiteAdministratorCreator", "SiteAdministratorExplorer", "ServerAdministrator"])
@pytest.mark.parametrize("item", ["project", "workbook", "datasource"])
def test_full_ceiling_roles(role, item):
    assert C.role_ceiling(role, item) == frozenset(C.CAPS_BY_TYPE[item])


def test_explorer_ceiling():
    wb = C.role_ceiling("Explorer", "workbook")
    assert "WebAuthoring" in wb and "ExportXml" in wb
    assert not wb & {"Write", "Delete", "ChangePermissions", "ChangeHierarchy"}
    assert C.role_ceiling("Explorer", "datasource") == {"Read", "Connect"}
    assert C.role_ceiling("Explorer", "project") == {"Read"}


def test_viewer_and_unlicensed_ceiling():
    assert C.role_ceiling("Viewer", "workbook") == {"Read", "Filter", "ViewComments", "AddComment", "ExportImage", "ExportData", "ViewUnderlyingData", "ShareView"}
    assert C.role_ceiling("Viewer", "datasource") == {"Read"}
    assert C.role_ceiling("Viewer", "project") == {"Read"}
    for item in C.CAPS_BY_TYPE:
        assert C.role_ceiling("Unlicensed", item) == frozenset()
        assert C.role_ceiling("Nonsense", item) == frozenset()


def test_role_helpers():
    assert C.can_publish("Creator") and C.can_publish("ExplorerCanPublish") and C.can_publish("SiteAdministratorExplorer")
    assert not C.can_publish("Explorer") and not C.can_publish("Viewer") and not C.can_publish("Unlicensed")
    assert C.is_admin("SiteAdministratorExplorer") and not C.is_admin("Creator")
    assert C.can_lead("Explorer") and not C.can_lead("Viewer") and not C.can_lead("Unlicensed")
    C.validate_role("Viewer")
    with pytest.raises(ValueError):
        C.validate_role("Boss")


# ---------- resolve_rules ----------
def test_resolve_rules_user_beats_group_and_deny_beats_allow():
    rules = [R("group", G1, "Read"), R("group", G2, "Read", "deny"),          # group conflict -> deny
             R("group", G1, "Write"), R("user", U, "Write", "deny"),          # user deny beats group allow
             R("group", G2, "Filter", "deny"), R("user", U, "Filter"),        # user allow beats group deny
             R("group", 99, "Delete"), R("user", 2, "Delete")]                # other people's rules ignored
    out = resolve_rules(rules, U, [G1, G2])
    assert out == {"Read": False, "Write": False, "Filter": True}


def test_resolve_rules_empty_and_iterables():
    assert resolve_rules([], U, []) == {}
    assert resolve_rules([R("group", G1, "Read")], U, (g for g in [G1])) == {"Read": True}
    assert resolve_rules([R("group", G1, "Read")], U, frozenset()) == {}


# ---------- effective_capabilities ----------
def test_no_rules_means_nothing():
    assert eff("Creator") == frozenset()


def test_user_and_group_allow_union():
    rules = [R("user", U, "Read"), R("group", G1, "Filter"), R("group", G2, "ExportImage")]
    assert eff("Creator", rules) == {"Read", "Filter", "ExportImage"}


def test_other_groups_rules_ignored():
    assert eff("Creator", [R("group", 77, "Read")]) == frozenset()


def test_deny_beats_allow_between_groups_and_user_wins_over_groups():
    base = [R("group", G1, "Read"), R("group", G1, "Write"), R("group", G2, "Write", "deny")]
    assert eff("Creator", base) == {"Read"}
    assert eff("Creator", base + [R("user", U, "Write")]) == {"Read", "Write"}
    assert eff("Creator", base + [R("user", U, "Read", "deny")]) == frozenset()   # no Read -> nothing


def test_deny_on_one_capability_does_not_touch_others():
    rules = [R("user", U, "Read"), R("user", U, "Filter"), R("user", U, "Delete", "deny")]
    assert eff("Creator", rules) == {"Read", "Filter"}


def test_nothing_works_without_read():
    assert eff("Creator", [R("user", U, "Write"), R("user", U, "Delete")]) == frozenset()
    assert eff("Creator", [R("user", U, "Write"), R("user", U, "Read")]) == {"Read", "Write"}


def test_viewer_ceiling_caps_allows():
    rules = [R("user", U, c) for c in C.WORKBOOK_CAPS]
    assert eff("Viewer", rules) == C.role_ceiling("Viewer", "workbook")
    assert "WebAuthoring" not in eff("Viewer", rules)


def test_explorer_gets_web_edit_but_not_save():
    rules = [R("user", U, c) for c in C.WORKBOOK_CAPS]
    got = eff("Explorer", rules)
    assert "WebAuthoring" in got and "Write" not in got and "Delete" not in got


def test_explorer_can_publish_and_creator_get_everything_granted():
    rules = [R("user", U, c) for c in C.WORKBOOK_CAPS]
    assert eff("ExplorerCanPublish", rules) == ALLW
    assert eff("Creator", rules) == ALLW


def test_datasource_connect():
    rules = [R("user", U, "Read"), R("user", U, "Connect"), R("user", U, "Write")]
    assert eff("Explorer", rules, item="datasource") == {"Read", "Connect"}
    assert eff("Viewer", rules, item="datasource") == {"Read"}
    assert eff("Creator", rules, item="datasource") == {"Read", "Connect", "Write"}


def test_unlicensed_gets_nothing_even_owner_or_leader():
    rules = [R("user", U, c) for c in C.WORKBOOK_CAPS]
    assert eff("Unlicensed", rules, is_owner=True, is_leader=True) == frozenset()
    assert eff("Unlicensed", [], item="project", is_owner=True) == frozenset()


@pytest.mark.parametrize("role", ["ServerAdministrator", "SiteAdministratorCreator", "SiteAdministratorExplorer"])
@pytest.mark.parametrize("item", ["project", "workbook", "datasource"])
def test_admins_get_everything_even_denied_or_locked(role, item):
    rules = [R("user", U, c, "deny") for c in C.CAPS_BY_TYPE[item]]
    assert eff(role, rules, item=item, locked=True) == frozenset(C.CAPS_BY_TYPE[item])


def test_leader_beats_deny_and_gets_all():
    rules = [R("user", U, c, "deny") for c in C.WORKBOOK_CAPS]
    assert eff("Creator", rules, is_leader=True) == ALLW
    assert eff("Explorer", rules, is_leader=True) == C.role_ceiling("Explorer", "workbook")
    assert eff("Creator", rules, is_leader=True, locked=True) == ALLW


def test_viewer_is_never_a_leader():
    assert eff("Viewer", [R("user", U, "Read")], is_leader=True) == {"Read"}
    got = eff("Viewer", [R("user", U, "Read"), R("user", U, "ProjectLeader")], item="project")
    assert got == {"Read"}


def test_project_leader_through_rules():
    got = eff("Creator", [R("group", G1, "ProjectLeader")], item="project")
    assert got == frozenset(C.PROJECT_CAPS)
    got = eff("Explorer", [R("user", U, "ProjectLeader")], item="project")
    assert got == {"Read"}  # Explorer leads but the ceiling for projects is Read
    assert eff("Creator", [R("group", G1, "ProjectLeader"), R("user", U, "ProjectLeader", "deny")], item="project") == frozenset()


def test_project_write_needs_read():
    assert eff("Creator", [R("user", U, "Write")], item="project") == frozenset()
    assert eff("Creator", [R("user", U, "Write"), R("group", G2, "Read")], item="project") == {"Read", "Write"}


def test_owner_cannot_be_denied():
    rules = [R("user", U, c, "deny") for c in C.WORKBOOK_CAPS]
    assert eff("Creator", rules, is_owner=True) == ALLW
    assert eff("Creator", [], is_owner=True) == ALLW


def test_owner_in_locked_project_cannot_change_permissions():
    got = eff("Creator", [], is_owner=True, locked=True)
    assert got == ALLW - {"ChangePermissions"}
    got = eff("Creator", [], item="datasource", is_owner=True, locked=True)
    assert "ChangePermissions" not in got and "Write" in got and "Delete" in got


def test_owner_capped_by_role():
    assert eff("Viewer", [], is_owner=True) == C.role_ceiling("Viewer", "workbook")
    assert eff("Explorer", [], is_owner=True) == C.role_ceiling("Explorer", "workbook")


def test_unknown_capability_names_are_ignored():
    rules = [R("user", U, "Read"), R("user", U, "Bogus"), R("user", U, "ProjectLeader")]
    assert eff("Creator", rules) == {"Read"}     # ProjectLeader is not a workbook capability


def test_inputs_not_mutated_and_result_is_frozenset():
    rules = [R("user", U, "Read")]
    groups = [G1]
    out = effective_capabilities("workbook", site_role="Creator", user_id=U, group_ids=groups, rules=rules)
    assert isinstance(out, frozenset) and rules == [R("user", U, "Read")] and groups == [G1]


def test_group_ids_can_be_any_iterable():
    rules = [R("group", G1, "Read")]
    for g in ([G1], {G1}, (G1,), frozenset([G1]), iter([G1])):
        assert eff("Creator", rules, groups=g) == {"Read"}
