# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile sheet filters into context, dimension, and measure conditions."""

from dataclasses import dataclass, field, replace
from typing import Any, Dict, List, Optional

from sqlglot import exp

from .errors import FormulaError
from .funcdef import Ctx, lit
from .pills import build_pill
from .translate import translate_formula


@dataclass
class FilterPlan:
    """Conditions for the three filtering stages of the sheet pipeline."""

    context: List[exp.Expression] = field(default_factory=list)
    dimension: List[exp.Expression] = field(default_factory=list)
    measure: List[exp.Expression] = field(default_factory=list)


def _lookup_key(mapping: Dict[str, Any], name: str) -> Optional[str]:
    if name in mapping:
        return name
    folded = name.casefold()
    for key in mapping:
        if isinstance(key, str) and key.casefold() == folded:
            return key
    return None


def _field_ref(name: str) -> str:
    return "[" + name.replace("]", "]]") + "]"


def _require_sql(info) -> exp.Expression:
    if info.sql is None:
        raise FormulaError(
            "Field [{}] cannot be used by this filter".format(info.field), 0
        )
    return info.sql


# The extracted modules import the shared helpers above, so load their
# re-exported definitions only after those helpers have been initialized.
from .filter_relative import (
    _DATE_TYPES,
    _RELATIVE_UNITS,
    _date_trunc,
    _integer,
    _interval,
    _relative_date_condition,
)
from .filter_top import (
    _aggregate_condition,
    _relation_table,
    _top_condition,
    _top_n,
)


def _selection_info(name, ctx: Ctx):
    """Resolve a selection as a plain, row-level dimension pill (``name`` is a field name or a dimension pill).

    Numeric fields normally default to SUM when used as pills. Dashboard
    selections are member selections, however, so their numeric values must
    remain row-level keys rather than becoming aggregate HAVING filters.
    """
    if isinstance(name, dict):
        pill = dict(name)
        pill.setdefault("agg", "NONE")
        pill.setdefault("discrete", True)
        name = str(pill.get("field") or "")
    else:
        pill = {"field": name, "agg": "NONE", "discrete": True}
    info = build_pill(pill, "filter", ctx)
    if info.kind == "dim":
        return info
    if info.kind == "measure":
        typed = translate_formula(_field_ref(name), ctx)
        if not typed.is_agg:
            return replace(
                info,
                type=typed.type,
                role="dimension",
                agg="NONE",
                kind="dim",
                sql=typed.sql,
            )
    raise FormulaError(
        "Selection filters require a dimension field: [{}]".format(name), 0
    )


def _literal(value: Any, type_name: str) -> exp.Expression:
    if type_name in _DATE_TYPES and isinstance(value, str):
        target = "DATE" if type_name == "date" else "TIMESTAMP"
        return exp.Cast(
            this=exp.Literal.string(value),
            to=exp.DataType.build(target),
        )
    return lit(value)


def _is_null(sql: exp.Expression) -> exp.Expression:
    return exp.Is(this=sql.copy(), expression=exp.Null())


def _is_not_null(sql: exp.Expression) -> exp.Expression:
    return exp.Not(this=exp.Paren(this=_is_null(sql)))


def _categorical_condition(
    info, values: Any, exclude: bool
) -> exp.Expression:
    field_sql = _require_sql(info)
    if values is None:
        values = []
    if isinstance(values, (str, bytes)) or not isinstance(
        values, (list, tuple, set)
    ):
        raise FormulaError("Categorical filter values must be a list", 0)

    items = list(values)
    includes_null = any(value is None for value in items)
    literals = [
        _literal(value, info.type)
        for value in items
        if value is not None
    ]

    if not literals:
        if exclude:
            if includes_null:
                return _is_not_null(field_sql)
            return exp.Boolean(this=True)
        if includes_null:
            return _is_null(field_sql)
        return exp.Boolean(this=False)

    in_condition = exp.In(this=field_sql.copy(), expressions=literals)
    if not exclude:
        if includes_null:
            return exp.Or(
                this=in_condition,
                expression=_is_null(field_sql),
            )
        return in_condition

    not_in_condition = exp.Not(this=exp.Paren(this=in_condition))
    if includes_null:
        # NULL was explicitly excluded, and NOT IN alone is NULL-aware only
        # for non-NULL inputs.
        return exp.And(
            this=not_in_condition,
            expression=_is_not_null(field_sql),
        )
    # Exclusion is the complement of member inclusion: an unmentioned NULL
    # member remains visible instead of being lost to three-valued logic.
    return exp.Or(
        this=not_in_condition,
        expression=_is_null(field_sql),
    )


def _range_condition(
    info, specification: dict
) -> Optional[exp.Expression]:
    minimum = specification.get("min")
    maximum = specification.get("max")
    if minimum is None and maximum is None:
        return None

    field_sql = _require_sql(info)
    conditions: List[exp.Expression] = []
    if minimum is not None:
        conditions.append(
            exp.GTE(
                this=field_sql.copy(),
                expression=_literal(minimum, info.type),
            )
        )
    if maximum is not None:
        conditions.append(
            exp.LTE(
                this=field_sql.copy(),
                expression=_literal(maximum, info.type),
            )
        )
    if len(conditions) == 1:
        return conditions[0]
    return exp.And(this=conditions[0], expression=conditions[1])


def _with_null_handling(condition, info, specification: dict):
    """includeNull: also keep rows where the field is NULL; special: 'null' keeps only NULLs, 'non_null' drops them."""
    field_sql = _require_sql(info)
    special = str(specification.get("special") or "").lower()
    if special == "null":
        return _is_null(field_sql.copy())
    if special == "non_null":
        return _is_not_null(field_sql.copy())
    if specification.get("includeNull") is True and condition is not None:
        return exp.Paren(this=exp.Or(this=exp.Paren(this=condition), expression=_is_null(field_sql.copy())))
    if specification.get("includeNull") is False and condition is None:
        return _is_not_null(field_sql.copy())
    return condition


def _simple_target(
    plan: FilterPlan, info, context: bool
) -> List[exp.Expression]:
    if info.kind == "measure":
        if context:
            raise FormulaError(
                "Measure filters cannot be context filters", 0
            )
        return plan.measure
    if info.kind != "dim":
        raise FormulaError("This pill cannot be used as a filter", 0)
    return plan.context if context else plan.dimension


def _semi_join_target(
    plan: FilterPlan, info, context: bool
) -> List[exp.Expression]:
    if info.kind != "dim":
        raise FormulaError(
            "Top and condition filters require a dimension pill", 0
        )
    return plan.context if context else plan.dimension


def build_filters(
    filters: List[dict],
    ctx: Ctx,
    rel: str,
    parameter_values: dict,
    selection: Optional[dict] = None,
    base_rel: str = "base",
) -> FilterPlan:
    """Build filter conditions for the context, dimension, and HAVING stages.

    Dimension top/condition semi-joins read from ``rel``, the relation after
    context filtering. Context semi-joins instead read from ``base_rel`` so
    their rankings and aggregate conditions are evaluated over base rows.
    """
    plan = FilterPlan()

    for specification in filters or []:
        kind = str(specification.get("kind") or "").lower()
        if kind not in {
            "categorical",
            "range",
            "relative_date",
            "wildcard",
            "formula",
            "top",
            "condition",
            "tuples",
        }:
            raise FormulaError(
                "Unsupported filter kind '{}'".format(kind), 0
            )

        if kind == "formula":
            # "Use formula": a row-level boolean formula is an ordinary WHERE; an aggregate one is a condition filter on the field
            from .translate import translate_formula

            typed = translate_formula(str(specification.get("formula") or ""), ctx)
            if not typed.is_agg:
                if typed.type not in ("boolean", "unknown", "null"):
                    raise FormulaError("A formula filter must be a boolean expression", 0)
                (plan.context if specification.get("context") else plan.dimension).append(typed.sql)
                continue
            specification = dict(specification, kind="condition", condition=specification.get("formula"))
            kind = "condition"
        if kind == "tuples":
            from .filter_tuples import tuples_condition, tuples_infos

            condition = tuples_condition(tuples_infos(specification, ctx, _selection_info), specification, ctx.target_dialect or ctx.dialect)
            (plan.context if specification.get("context") else plan.dimension).append(condition)
            continue
        field_pill = dict(specification.get("field") or {})
        if kind == "relative_date":
            field_pill["date"] = None   # a relative window applies to the exact date, whatever date part the pill shows
        info = build_pill(field_pill, "filter", ctx)
        context = bool(specification.get("context", False))

        if kind == "categorical":
            condition: Optional[exp.Expression] = _categorical_condition(
                info,
                specification.get("values"),
                bool(specification.get("exclude", False)),
            )
        elif kind == "range":
            condition = _range_condition(info, specification)
        elif kind == "relative_date":
            condition = _relative_date_condition(info, specification)
        elif kind == "wildcard":
            from .filter_wildcard import wildcard_condition

            condition = wildcard_condition(
                _require_sql(info),
                specification.get("wildcard") or {},
                bool(specification.get("exclude", False)),
            )
        else:
            condition = None

        if kind in {"range", "relative_date"}:
            condition = _with_null_handling(condition, info, specification)
        if kind in {"categorical", "range", "relative_date", "wildcard"}:
            if condition is not None:
                _simple_target(plan, info, context).append(condition)
            continue

        source = base_rel if context else rel
        target = _semi_join_target(plan, info, context)
        if kind == "top":
            top = specification.get("top") or {}
            by_pill = top.get("by")
            if not isinstance(by_pill, dict):
                raise FormulaError("A top filter requires a by pill", 0)
            by_info = build_pill(by_pill, "filter", ctx)
            if by_info.kind != "measure":
                raise FormulaError(
                    "A top filter must rank by an aggregate measure", 0
                )
            direction = str(top.get("direction") or "top").lower()
            if direction not in {"top", "bottom"}:
                raise FormulaError(
                    "Top filter direction must be top or bottom", 0
                )
            target.append(
                _top_condition(
                    info,
                    by_info,
                    _top_n(specification, parameter_values, ctx),
                    direction,
                    source,
                )
            )
        else:
            target.append(
                _aggregate_condition(
                    info,
                    specification.get("condition"),
                    ctx,
                    source,
                )
            )

    for name, values in (selection or {}).items():
        info = _selection_info(str(name), ctx)
        plan.dimension.append(
            _categorical_condition(info, values, exclude=False)
        )

    return plan


__all__ = ["FilterPlan", "build_filters"]
