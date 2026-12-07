# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure permission-rule resolution for projects and published content."""

from dataclasses import dataclass
from typing import Dict, FrozenSet, Iterable, List

from .capabilities import CAPS_BY_TYPE, can_lead, is_admin, role_ceiling


@dataclass(frozen=True)
class Rule:
    """A single capability allowance or denial for a user or group."""

    grantee_type: str
    grantee_id: int
    capability: str
    mode: str


def resolve_rules(
    rules: Iterable[Rule], user_id: int, group_ids: Iterable[int]
) -> Dict[str, bool]:
    """Resolve rules, with user decisions first and group denies winning."""
    groups = frozenset(group_ids)
    user_modes: Dict[str, str] = {}
    group_modes: Dict[str, List[str]] = {}

    for rule in rules:
        if rule.grantee_type == "user" and rule.grantee_id == user_id:
            user_modes[rule.capability] = rule.mode
        elif rule.grantee_type == "group" and rule.grantee_id in groups:
            group_modes.setdefault(rule.capability, []).append(rule.mode)

    resolved: Dict[str, bool] = {}
    for capability in set(user_modes) | set(group_modes):
        if capability in user_modes:
            resolved[capability] = user_modes[capability] == "allow"
            continue

        modes = group_modes[capability]
        if "deny" in modes:
            resolved[capability] = False
        elif "allow" in modes:
            resolved[capability] = True

    return resolved


def effective_capabilities(
    item_type: str,
    *,
    site_role: str,
    user_id: int,
    group_ids: Iterable[int],
    rules: Iterable[Rule],
    is_owner: bool = False,
    is_leader: bool = False,
    locked: bool = False,
) -> FrozenSet[str]:
    """Return the capabilities effectively held by a user on an item."""
    ceiling = role_ceiling(site_role, item_type)
    if not ceiling:
        return frozenset()

    if is_admin(site_role):
        return ceiling

    resolved = resolve_rules(rules, user_id, group_ids)
    leader_by_rule = (
        item_type == "project" and resolved.get("ProjectLeader") is True
    )
    leadership_allowed = can_lead(site_role)
    if leadership_allowed and (is_leader or leader_by_rule):
        return ceiling

    item_caps = CAPS_BY_TYPE.get(item_type, ())
    allowed = {
        capability
        for capability in item_caps
        if resolved.get(capability) is True
    }

    if is_owner:
        allowed.update(item_caps)
        if locked:
            allowed.discard("ChangePermissions")

    if "Read" not in allowed:
        return frozenset()

    result = allowed.intersection(ceiling)
    if not (leadership_allowed and resolved.get("ProjectLeader") is True):
        result.discard("ProjectLeader")

    return frozenset(result)
