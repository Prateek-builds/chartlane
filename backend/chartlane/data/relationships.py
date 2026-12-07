# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Evaluate worksheets whose fields come from related logical tables."""

import copy
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple

import chartlane.data.model_engine as model_engine
import chartlane.data.rel_graph as rel_graph
import chartlane.data.rel_merge as rel_merge
import chartlane.data.rel_sql as rel_sql


field_sources = rel_graph.field_sources

__all__ = ["field_sources", "run_relationship_sheet"]


Pill = Mapping[str, Any]
Result = Dict[str, Any]
ColumnOrder = Tuple[Any, Any]


def _agg(pill: Mapping[str, Any]) -> str:
    return str(pill.get("agg") or "NONE").strip().upper()


def _field_table(
    pill: Pill, field_tables: Mapping[str, str]
) -> Optional[str]:
    field = pill.get("field")
    if not isinstance(field, str):
        return None
    return field_tables.get(field.casefold())


def _field_table_map(sources: Mapping[str, str]) -> Dict[str, str]:
    field_tables: Dict[str, str] = {}
    for name, table in sources.items():
        field_tables.setdefault(str(name).casefold(), table)
    return field_tables


def _unsupported(feature: str) -> None:
    raise ValueError(f"{feature} is not supported across related tables yet")


def _check_unsupported_features(
    sheet: Mapping[str, Any], pills: Sequence[Tuple[str, Pill]]
) -> None:
    for _, pill in pills:
        if pill.get("tableCalc"):
            _unsupported("table calculations")

    totals = sheet.get("totals") or {}
    if isinstance(totals, Mapping) and any(
        totals.get(flag) for flag in ("grandRow", "grandColumn", "subtotals")
    ):
        _unsupported("totals")

    for key, feature in (
        ("referenceLines", "reference lines"),
        ("trendLines", "trend lines"),
        ("forecast", "forecast"),
        ("pages", "pages"),
    ):
        if sheet.get(key):
            _unsupported(feature)


def _is_foreign_measure(
    pill: Any,
    measure_table: str,
    field_tables: Mapping[str, str],
    force_measure: bool = False,
) -> bool:
    if not isinstance(pill, Mapping):
        return False
    if not force_measure and _agg(pill) == "NONE":
        return False
    owner = _field_table(pill, field_tables)
    return owner is not None and owner != measure_table


def _removed_measure_keys(
    pills: Sequence[Tuple[str, Pill]],
    measure_table: str,
    field_tables: Mapping[str, str],
) -> Tuple[Set[Tuple[str, str]], Set[str]]:
    keys: Set[Tuple[str, str]] = set()
    fields: Set[str] = set()
    for kind, pill in pills:
        if kind != "measure":
            continue
        owner = _field_table(pill, field_tables)
        if owner is None or owner == measure_table:
            continue
        field = pill.get("field")
        if isinstance(field, str):
            field_key = field.casefold()
            keys.add((field_key, _agg(pill)))
            fields.add(field_key)
    return keys, fields


def _sort_uses_removed_measure(
    sort: Any,
    removed_keys: Set[Tuple[str, str]],
    removed_fields: Set[str],
) -> bool:
    if not isinstance(sort, Mapping):
        return False

    candidates: List[Tuple[Mapping[str, Any], bool]] = []
    for key in ("pill", "field", "by"):
        value = sort.get(key)
        if isinstance(value, Mapping) and isinstance(value.get("field"), str):
            candidates.append((value, False))
        elif key in ("field", "by") and isinstance(value, str):
            agg_key = "agg" if key == "field" else "byAgg"
            agg = sort.get(agg_key)
            candidates.append(({"field": value, "agg": agg}, agg is None))

    for pill, field_only in candidates:
        field = str(pill["field"]).casefold()
        if (field, _agg(pill)) in removed_keys:
            return True
        if field_only and field in removed_fields:
            return True
    return False


def _sheet_for_measure_table(
    sheet: Mapping[str, Any],
    pills: Sequence[Tuple[str, Pill]],
    measure_table: str,
    field_tables: Mapping[str, str],
) -> Dict[str, Any]:
    sub_sheet = copy.deepcopy(dict(sheet))

    for shelf in ("columns", "rows"):
        value = sub_sheet.get(shelf)
        if isinstance(value, list):
            sub_sheet[shelf] = [
                pill
                for pill in value
                if not _is_foreign_measure(pill, measure_table, field_tables)
            ]

    marks = sub_sheet.get("marks")
    if isinstance(marks, dict):
        for channel in ("color", "size", "shape", "angle"):
            if _is_foreign_measure(
                marks.get(channel), measure_table, field_tables
            ):
                marks[channel] = None
        for channel in ("label", "detail", "path", "tooltip"):
            value = marks.get(channel)
            if isinstance(value, list):
                marks[channel] = [
                    pill
                    for pill in value
                    if not _is_foreign_measure(
                        pill, measure_table, field_tables
                    )
                ]

    measure_values = sub_sheet.get("measureValues")
    if isinstance(measure_values, list):
        sub_sheet["measureValues"] = [
            pill
            for pill in measure_values
            if not _is_foreign_measure(
                pill, measure_table, field_tables, force_measure=True
            )
        ]

    removed_keys, removed_fields = _removed_measure_keys(
        pills, measure_table, field_tables
    )
    sorts = sub_sheet.get("sort")
    if isinstance(sorts, list):
        sub_sheet["sort"] = [
            sort
            for sort in sorts
            if not _sort_uses_removed_measure(
                sort, removed_keys, removed_fields
            )
        ]

    return sub_sheet


def _column_order_key(column: Mapping[str, Any]) -> ColumnOrder:
    return (column.get("shelf"), column.get("name"))


def _column_matches_pill(column: Mapping[str, Any], pill: Pill) -> bool:
    if column.get("role") == "dimension":
        return False
    field = column.get("field")
    pill_field = pill.get("field")
    if not isinstance(field, str) or not isinstance(pill_field, str):
        return False
    return field.casefold() == pill_field.casefold() and _agg(column) == _agg(pill)


def _merge_order(
    results: Sequence[Result], pills: Sequence[Tuple[str, Pill]]
) -> List[ColumnOrder]:
    """Dimensions follow the first result; measures follow the sheet's pills."""
    order: List[ColumnOrder] = []
    seen: Set[ColumnOrder] = set()

    first_columns = results[0].get("columns") or []
    for column in first_columns:
        if column.get("role") != "dimension":
            continue
        key = _column_order_key(column)
        if key not in seen:
            seen.add(key)
            order.append(key)

    for kind, pill in pills:
        if kind != "measure":
            continue
        for result in results:
            matched = False
            for column in result.get("columns") or []:
                if not _column_matches_pill(column, pill):
                    continue
                key = _column_order_key(column)
                if key in seen:
                    continue
                seen.add(key)
                order.append(key)
                matched = True
                break
            if matched:
                break

    return order



def _drop_phantom_rows(result, table, sources):
    """A row with no measure value and Null in every dimension owned by the measure table `table` has no fact row behind it
    (it only exists because another table's member found no match): Tableau does not show it as a mark."""
    columns = result.get("columns") or []
    measure_idx = [i for i, c in enumerate(columns) if c.get("role") == "measure"]
    own_dims = [i for i, c in enumerate(columns)
                if c.get("role") == "dimension" and sources.get(str(c.get("field"))) == table]
    if not measure_idx or not own_dims:
        return result
    keep = [row for row in result["rows"]
            if any(row[i] is not None for i in measure_idx) or any(row[i] is not None for i in own_dims)]
    return dict(result, rows=keep) if len(keep) != len(result["rows"]) else result

def run_relationship_sheet(
    workbook: Mapping[str, Any],
    sheet: Mapping[str, Any],
    datasource: Mapping[str, Any],
    runner: Any,
    dialect: str,
    run_one: Callable[[Mapping[str, Any], Optional[str]], Result],
) -> Result:
    """Run one aggregate per measure table, then outer-merge their answers."""
    del workbook  # The sub-run retains the workbook context captured by run_one.

    model = datasource["model"]
    columns_of = model_engine.probe_columns(runner, dialect)
    sources = rel_graph.field_sources(datasource, runner, dialect)
    pills = rel_graph.sheet_pills(sheet)
    used = rel_graph.tables_used(sheet, sources)

    _check_unsupported_features(sheet, pills)
    if not used:
        raise ValueError("the relationship sheet does not use any logical tables")

    field_tables = _field_table_map(sources)

    measure_tables: List[str] = []
    for kind, pill in pills:
        if kind != "measure":
            continue
        table = _field_table(pill, field_tables)
        if table is not None and table not in measure_tables:
            measure_tables.append(table)

    if not measure_tables:
        relation = rel_sql.relation_sql(
            model, used[0], used[1:], columns_of, dialect
        )[0]
        return run_one(sheet, relation)

    # Tables needed to resolve dimensions or filters must be present in every
    # applicable sub-query. Measure-only tables are queried separately so their
    # row grain cannot duplicate another table's measures.
    dimension_filter_tables: Set[str] = set()
    for kind, pill in pills:
        if kind == "measure":
            continue
        table = _field_table(pill, field_tables)
        if table is not None:
            dimension_filter_tables.add(table)

    results: List[Result] = []
    for measure_table in measure_tables:
        sub_sheet = _sheet_for_measure_table(
            sheet, pills, measure_table, field_tables
        )
        others = [
            table
            for table in used
            if table != measure_table and table in dimension_filter_tables
        ]
        relation = rel_sql.relation_sql(
            model, measure_table, others, columns_of, dialect
        )[0]
        results.append(_drop_phantom_rows(run_one(sub_sheet, relation), measure_table, sources))

    if len(results) == 1:
        return results[0]

    return rel_merge.merge_results(results, _merge_order(results, pills))
