# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Table-calculation detection and typing helpers for pill formulas."""

import copy
from dataclasses import fields as dataclass_fields
from typing import Any, Tuple

from . import ast as nodes
from .errors import FormulaError
from .funcdef import TABLECALC, Ctx
from .parser import parse
from .pills import _lookup_key
from .registry import get as get_function
from .translate import Typed, translate, translate_formula


def _is_tablecalc_call(node: nodes.Node) -> bool:
    if not isinstance(node, nodes.Call):
        return False
    function = get_function(node.name)
    return function is not None and function.kind == TABLECALC


def _contains_tablecalc(
    node: nodes.Node, ctx: Ctx, stack: Tuple[str, ...]
) -> bool:
    """Inspect a calc AST, following references to other calculated fields."""
    for item in nodes.walk(node):
        if _is_tablecalc_call(item):
            return True
        if isinstance(item, nodes.Field):
            calc_key = _lookup_key(ctx.calcs, item.name)
            if calc_key is None:
                continue
            marker = calc_key.casefold()
            if marker in stack:
                continue
            nested = parse(ctx.calcs[calc_key])
            if _contains_tablecalc(nested, ctx, stack + (marker,)):
                return True
    return False


def _map_value(value: Any, mapper) -> Any:
    if isinstance(value, nodes.Node):
        return mapper(value)
    if isinstance(value, list):
        return [_map_value(item, mapper) for item in value]
    if isinstance(value, tuple):
        return tuple(_map_value(item, mapper) for item in value)
    return value


def _map_children(node: nodes.Node, mapper) -> nodes.Node:
    clone = copy.copy(node)
    for definition in dataclass_fields(node):
        if definition.name == "pos":
            continue
        setattr(
            clone,
            definition.name,
            _map_value(getattr(node, definition.name), mapper),
        )
    return clone


def _without_tablecalcs(
    node: nodes.Node, ctx: Ctx, stack: Tuple[str, ...]
) -> nodes.Node:
    """Replace table-calc calls by representative inner expressions for typing.

    The normal translator owns table-calc SQL in result mode. For pill metadata we
    only need the formula's value type, so a table-calc call can be represented by
    its first argument (or an integer for argument-less functions such as INDEX).
    """
    if isinstance(node, nodes.Field):
        calc_key = _lookup_key(ctx.calcs, node.name)
        if calc_key is not None:
            marker = calc_key.casefold()
            if marker in stack:
                raise FormulaError(
                    "Circular calculated field reference: [{}]".format(node.name),
                    node.pos,
                )
            nested = parse(ctx.calcs[calc_key])
            return _without_tablecalcs(nested, ctx, stack + (marker,))

    if _is_tablecalc_call(node):
        ret = get_function(node.name).ret  # real/integer results are typed by their own return type, not the argument's
        if ret == "real":
            return nodes.Num(1.5, pos=node.pos)
        if node.args and ret not in ("integer", "boolean"):
            return _without_tablecalcs(node.args[0], ctx, stack)
        return nodes.Num(1, pos=node.pos)

    return _map_children(
        node, lambda child: _without_tablecalcs(child, ctx, stack)
    )


def _translate_tablecalc_calc(
    field_ref: str,
    calc_node: nodes.Node,
    calc_key: str,
    ctx: Ctx,
) -> Typed:
    """Translate through the normal path, with a metadata-only fallback.

    Newer translators return table-calc metadata directly. The base-row translator
    may instead reject table-calc calls; in that case translate a sanitized AST to
    obtain the type while leaving the original formula untouched.
    """
    try:
        return translate_formula(field_ref, ctx)
    except FormulaError:
        sanitized = _without_tablecalcs(
            calc_node, ctx, (calc_key.casefold(),)
        )
        return translate(sanitized, ctx)
