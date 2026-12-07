# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""User and row-security functions backed by the current viewer identity."""
from typing import Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, reg
from chartlane.identity import ANONYMOUS, ViewerContext


FUNCS: Dict[str, FuncDef] = {}

_ALL_USERS = "All Users"


def _viewer(ctx: Ctx) -> ViewerContext:
    """Return the signed-in viewer, or the anonymous identity when absent."""
    return ctx.viewer if ctx.viewer is not None else ANONYMOUS


def _username(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return exp.Literal.string(_viewer(ctx).username)


def _fullname(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return exp.Literal.string(_viewer(ctx).full_name)


def _userdomain(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return exp.Literal.string(_viewer(ctx).domain)


def _group_names(viewer: ViewerContext) -> List[str]:
    """Groups usable by a dynamic IN predicate, including built-in membership."""
    groups = set(viewer.groups)
    if viewer.username:
        groups.add(_ALL_USERS)
    else:
        # All Users is built-in membership, not an ordinary assigned group.
        groups.discard(_ALL_USERS)
    return sorted(groups)


def _is_member_of(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    viewer = _viewer(ctx)
    group_arg = args[0]

    if isinstance(group_arg, exp.Null):
        return exp.Null()

    # Literal group names can be resolved without putting identity data in a
    # row-level predicate. Python string comparison keeps membership
    # case-sensitive.
    if isinstance(group_arg, exp.Literal) and group_arg.args.get("is_string"):
        group = group_arg.this
        if group == _ALL_USERS:
            return exp.Boolean(this=bool(viewer.username))
        return exp.Boolean(this=viewer.is_member_of(group))

    null_test = exp.Is(this=group_arg.copy(), expression=exp.Null())
    groups = _group_names(viewer)

    # An anonymous viewer has no groups. Avoid generating invalid IN () syntax
    # while retaining SQL's required NULL-in/NULL-out behavior.
    if not groups:
        return exp.Case(
            ifs=[exp.If(this=null_test, true=exp.Null())],
            default=exp.Boolean(this=False),
        )

    membership = exp.In(
        this=group_arg.copy(),
        expressions=[exp.Literal.string(group) for group in groups],
    )
    return exp.Case(
        ifs=[
            exp.If(this=null_test, true=exp.Null()),
            exp.If(this=membership, true=exp.Boolean(this=True)),
        ],
        default=exp.Boolean(this=False),
    )


def _is_username(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # SQL equality deliberately preserves NULL and performs a case-sensitive
    # comparison on the supported backends.
    return exp.EQ(
        this=args[0],
        expression=exp.Literal.string(_viewer(ctx).username),
    )


def _is_fullname(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return exp.EQ(
        this=args[0],
        expression=exp.Literal.string(_viewer(ctx).full_name),
    )


reg(
    FUNCS,
    "USERNAME",
    "User",
    "USERNAME()",
    "Returns the login name of the current viewer.",
    0,
    0,
    "string",
    _username,
)
reg(
    FUNCS,
    "FULLNAME",
    "User",
    "FULLNAME()",
    "Returns the display name of the current viewer.",
    0,
    0,
    "string",
    _fullname,
)
reg(
    FUNCS,
    "USERDOMAIN",
    "User",
    "USERDOMAIN()",
    "Returns the domain of the current viewer.",
    0,
    0,
    "string",
    _userdomain,
)
reg(
    FUNCS,
    "ISMEMBEROF",
    "User",
    "ISMEMBEROF(group)",
    "Returns whether the current viewer belongs to the given group.",
    1,
    1,
    "boolean",
    _is_member_of,
)
reg(
    FUNCS,
    "ISUSERNAME",
    "User",
    "ISUSERNAME(name)",
    "Returns whether name equals the current viewer's login name.",
    1,
    1,
    "boolean",
    _is_username,
)
reg(
    FUNCS,
    "ISFULLNAME",
    "User",
    "ISFULLNAME(name)",
    "Returns whether name equals the current viewer's display name.",
    1,
    1,
    "boolean",
    _is_fullname,
)
