# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Data source filter installation for sheet compilation."""

from typing import Any, Dict, List, Optional

import sqlglot
from sqlglot import exp

from .filters import build_filters
from .funcdef import Ctx


_RAW_RELATION = "_chartlane_sheet_raw_relation"
_DS_BASE = "__chartlane_ds_unfiltered"
_DS_RELATION = "__chartlane_datasource"


def _datasource(workbook: dict, sheet: dict) -> Optional[dict]:
    datasource_id = sheet.get("datasource")
    for datasource in workbook.get("datasources", []) or []:
        if datasource.get("id") == datasource_id:
            return datasource
    return None


def _reset_datasource_relation(engine: Any) -> None:
    """Restore the relation saved by a previous filtered-sheet compilation."""
    if hasattr(engine, _RAW_RELATION):
        engine.relation = getattr(engine, _RAW_RELATION)
        delattr(engine, _RAW_RELATION)


def _conjunction(conditions: List[exp.Expression]) -> Optional[exp.Expression]:
    if not conditions:
        return None
    result = conditions[0].copy()
    for condition in conditions[1:]:
        result = exp.And(this=result, expression=condition.copy())
    return result


def _unfiltered_subquery(relation: exp.Expression) -> exp.Subquery:
    return exp.Subquery(
        this=exp.select("*").from_(relation.copy()),
        alias=exp.TableAlias(
            this=exp.Identifier(this=_DS_BASE, quoted=False)
        ),
    )


def _inline_unfiltered_relation(
    condition: exp.Expression, relation: exp.Expression
) -> exp.Expression:
    """Make data-source top/condition rankings read the original relation."""
    def replace_source(node: exp.Expression) -> exp.Expression:
        if isinstance(node, exp.Table) and node.name == _DS_BASE:
            return _unfiltered_subquery(relation)
        return node

    return condition.transform(replace_source)


def _install_datasource_filters(
    datasource: dict,
    engine: Any,
    ctx: Ctx,
    parameter_values: Optional[Dict[str, Any]],
) -> None:
    """Hand sheet_sql a derived base relation containing data source filters.

    sheet_sql owns the CTE pipeline and creates its first ``base`` CTE from
    engine.relation. Installing a derived relation here therefore places these
    conditions before sheet context filters and every LOD. Top and condition
    filters get an inlined copy of the original relation so their rankings do
    not accidentally see the other data source filters.
    """
    specifications = datasource.get("filters") or []
    if not specifications:
        return

    # A data source filter is always source-scoped; its own `context` flag does
    # not move it to the sheet's context-filter stage.
    source_filters = []
    for specification in specifications:
        source_filter = dict(specification)
        source_filter["context"] = True
        source_filters.append(source_filter)

    plan = build_filters(
        source_filters,
        ctx,
        rel=_DS_BASE,
        parameter_values=parameter_values or {},
        base_rel=_DS_BASE,
    )
    if not plan.context:
        return

    raw_relation_sql = engine.relation
    relation = sqlglot.parse_one(raw_relation_sql, read=engine.dialect)
    conditions = [
        _inline_unfiltered_relation(condition, relation)
        for condition in plan.context
    ]

    filtered = exp.select("*").from_(relation.copy())
    condition = _conjunction(conditions)
    if condition is not None:
        filtered = filtered.where(condition)

    derived = exp.Subquery(
        this=filtered,
        alias=exp.TableAlias(
            this=exp.Identifier(this=_DS_RELATION, quoted=False)
        ),
    )

    # Retain the original relation for the next sheet using this engine. This
    # prevents derived relations from nesting when sheets are compiled in
    # succession, while leaving engines without data source filters untouched.
    setattr(engine, _RAW_RELATION, raw_relation_sql)
    engine.relation = derived.sql(dialect=engine.dialect)
