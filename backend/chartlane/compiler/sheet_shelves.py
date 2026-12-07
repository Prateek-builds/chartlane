# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shelf and pill collection helpers for sheet compilation."""

from typing import Any, Dict, Iterator, List, Optional, Tuple

from sqlglot import exp

from . import ast as nodes
from .funcdef import Ctx
from .parser import parse


def _as_pills(value: Any) -> List[dict]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def _shelf_pills(sheet: dict) -> Iterator[Tuple[str, dict]]:
    """Yield pills in result-column order, including their public shelf name."""
    for shelf in ("columns", "rows"):
        for pill in _as_pills(sheet.get(shelf)):
            if pill:
                yield shelf, pill

    marks = sheet.get("marks") or {}
    for shelf in ("color", "size", "shape", "angle"):
        pill = marks.get(shelf)
        if pill:
            yield shelf, pill

    for shelf in ("label", "detail", "path", "tooltip"):
        for pill in _as_pills(marks.get(shelf)):
            if pill:
                yield shelf, pill


def _pill_signature(pill: dict) -> tuple:
    """Return the identity used to suppress repeated shelf pills.

    Date mode is retained alongside the date part: PART and TRUNC for the same
    unit are different expressions and therefore cannot share a result column.
    """
    field = pill.get("field")
    field_key = field.casefold() if isinstance(field, str) else repr(field)
    agg = str(pill.get("agg") or "NONE").upper()

    date = pill.get("date")
    if isinstance(date, dict):
        part_value = date.get("part")
        mode_value = date.get("mode") or "part"
        part = str(part_value).lower() if part_value is not None else None
        mode = str(mode_value).lower()
    else:
        part = None
        mode = None

    return field_key, agg, part, mode, repr(pill.get("tableCalc"))


def _lookup_key(mapping: Dict[str, Any], name: Any) -> Optional[str]:
    if not isinstance(name, str):
        return None
    if name in mapping:
        return name
    folded = name.casefold()
    for key in mapping:
        if key.casefold() == folded:
            return key
    return None


def _contains_lod(field: Any, ctx: Ctx, stack: Tuple[str, ...] = ()) -> bool:
    """Whether a calculated field, directly or indirectly, contains an LOD."""
    calc_key = _lookup_key(ctx.calcs, field)
    if calc_key is None:
        return False

    marker = calc_key.casefold()
    if marker in stack:
        # Cycle reporting is left to build_pill/translate, which has the
        # authoritative calculated-field expansion logic.
        return False

    root = parse(ctx.calcs[calc_key])
    for node in nodes.walk(root):
        if isinstance(node, nodes.LOD):
            return True
        if isinstance(node, nodes.Field) and _contains_lod(
            node.name, ctx, stack + (marker,)
        ):
            return True
    return False


def _defer_until_lod_hook(pill: dict, ctx: Ctx) -> bool:
    """Identify pills that cannot contribute dimensions to the first pass."""
    if pill.get("tableCalc") is not None:
        return True

    agg = str(pill.get("agg") or "NONE").upper()
    if agg != "NONE":
        return True

    field = pill.get("field")
    if _contains_lod(field, ctx):
        return True

    field_key = _lookup_key(ctx.fields, field)
    if field_key is not None and ctx.fields[field_key] in {"integer", "real"}:
        return True
    return False


def _is_aggregate_expression(node: exp.Expression) -> bool:
    if isinstance(node, exp.AggFunc):
        return True
    if isinstance(node, exp.Anonymous):
        return str(node.name).upper() in {
            "ATTR",
            "CORR",
            "COVAR_POP",
            "COVAR_SAMP",
            "LISTAGG",
            "MEDIAN",
            "PERCENTILE_CONT",
            "PERCENTILE_DISC",
            "STDDEV",
            "STDDEV_POP",
            "STDDEV_SAMP",
            "STRING_AGG",
            "VAR_POP",
            "VAR_SAMP",
            "VARIANCE",
        }
    return False


def _wrap_inex_columns(
    sql: exp.Expression, column_names: set
) -> exp.Expression:
    """MAX-wrap INCLUDE/EXCLUDE values used outside an outer aggregate."""
    if not column_names:
        return sql

    def visit(node: exp.Expression, inside_aggregate: bool) -> exp.Expression:
        if (
            isinstance(node, exp.Column)
            and not node.table
            and node.name in column_names
        ):
            if inside_aggregate:
                return node
            return exp.Max(this=node.copy())

        child_inside_aggregate = inside_aggregate or _is_aggregate_expression(
            node
        )
        for argument, value in list(node.args.items()):
            if isinstance(value, exp.Expression):
                node.args[argument] = visit(value, child_inside_aggregate)
            elif isinstance(value, list):
                node.args[argument] = [
                    visit(item, child_inside_aggregate)
                    if isinstance(item, exp.Expression)
                    else item
                    for item in value
                ]
            elif isinstance(value, tuple):
                node.args[argument] = tuple(
                    visit(item, child_inside_aggregate)
                    if isinstance(item, exp.Expression)
                    else item
                    for item in value
                )
        return node

    return visit(sql.copy(), False)


def _new_mv(names_shelf: str) -> Dict[str, Any]:
    return {
        "names_shelf": names_shelf,
        "names_alias": ":Measure Names",
        "value_keys": [],
        "names": [],
    }
