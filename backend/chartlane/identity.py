# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Viewer identity shared by the query service, connectors and server.

M7 (server) builds a ViewerContext from the signed-in user; M6 (connectors) uses it to impersonate
the viewer on Trino and to fill [TableauServerUser] / [TableauServerUserFull] in initial SQL;
M5 (calcs) uses it for USERNAME(), FULLNAME(), USERDOMAIN() and ISMEMBEROF().
"""
from dataclasses import dataclass, field
from typing import FrozenSet, Optional


@dataclass(frozen=True)
class ViewerContext:
    username: str                      # login name, as Tableau's USERNAME() returns it
    full_name: str = ""                # display name, as FULLNAME()
    domain: str = ""                   # as USERDOMAIN()
    groups: FrozenSet[str] = field(default_factory=frozenset)  # group names, for ISMEMBEROF()
    site: str = "default"
    email: Optional[str] = None

    def is_member_of(self, group: str) -> bool:
        return group in self.groups


ANONYMOUS = ViewerContext(username="", full_name="")
