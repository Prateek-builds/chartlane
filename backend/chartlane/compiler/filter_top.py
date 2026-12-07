# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile top-N and aggregate condition filters."""

from sqlglot import exp

from .errors import FormulaError
from .filters import _integer, _lookup_key, _require_sql
from .funcdef import Ctx
from .translate import translate_formula


def _relation_table(name: str) -> exp.Expression:
    return exp.Table(this=exp.Identifier(this=name, quoted=True))


def _top_n(
    specification: dict, parameter_values: dict, ctx: Ctx
) -> int:
    top = specification.get("top") or {}
    if top.get("n") is not None and not top.get("nParam"):
        raw_value = top.get("n")
    else:
        parameter_name = top.get("nParam")
        if not parameter_name:
            raise FormulaError(
                "A top filter requires either n or nParam", 0
            )
        parameter_name = str(parameter_name)
        values = parameter_values or {}
        key = _lookup_key(values, parameter_name)
        raw_value = values[key] if key is not None else None
        if raw_value is None:
            key = _lookup_key(ctx.params, parameter_name)
            if key is None:
                raise FormulaError(
                    "Unknown parameter [{}]".format(parameter_name), 0
                )
            raw_value = ctx.params[key]
            if isinstance(raw_value, (tuple, list)) and len(raw_value) == 2:
                raw_value = raw_value[1]
    return _integer(raw_value, "Top N", 0)


def _top_condition(
    info,
    by_info,
    n: int,
    direction: str,
    source: str,
) -> exp.Expression:
    field_sql = _require_sql(info)
    aggregate_sql = _require_sql(by_info)

    inner = exp.Select(
        expressions=[
            exp.Alias(
                this=field_sql.copy(),
                alias=exp.Identifier(this="k", quoted=False),
            ),
            exp.Alias(
                this=aggregate_sql.copy(),
                alias=exp.Identifier(this="v", quoted=False),
            ),
        ]
    ).from_(_relation_table(source))
    inner = inner.group_by(field_sql.copy())
    inner = inner.order_by(
        exp.Ordered(
            this=exp.Column(
                this=exp.Identifier(this="v", quoted=False)
            ),
            desc=direction == "top",
            nulls_first=False,
        )
    )
    inner = inner.limit(n)

    ranked = exp.Subquery(
        this=inner,
        alias=exp.TableAlias(
            this=exp.Identifier(this="__chartlane_top", quoted=False)
        ),
    )
    outer = exp.Select(
        expressions=[
            exp.Column(this=exp.Identifier(this="k", quoted=False))
        ]
    ).from_(ranked)

    # IN subqueries must be Subquery nodes. Passing a bare Select makes
    # sqlglot render an incomplete `IN SELECT ...` predicate.
    return exp.In(
        this=field_sql.copy(),
        query=exp.Subquery(this=outer),
    )


def _aggregate_condition(
    info, formula: str, ctx: Ctx, source: str
) -> exp.Expression:
    if not isinstance(formula, str) or not formula.strip():
        raise FormulaError("A condition filter requires a formula", 0)
    typed = translate_formula(formula, ctx)
    if not typed.is_agg:
        raise FormulaError(
            "A condition filter must contain an aggregate", 0
        )
    if typed.type != "boolean":
        raise FormulaError("A condition filter must return a boolean", 0)

    field_sql = _require_sql(info)
    subquery = exp.Select(expressions=[field_sql.copy()]).from_(
        _relation_table(source)
    )
    subquery = subquery.group_by(field_sql.copy())
    subquery = subquery.having(typed.sql)
    return exp.In(
        this=field_sql.copy(),
        query=exp.Subquery(this=subquery),
    )
