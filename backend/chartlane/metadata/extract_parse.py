# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Formula reference and relational table extraction helpers."""

import re
from typing import Any, Dict, List, Optional, Set

import sqlglot
from sqlglot import exp


__all__ = ["formula_refs", "tables_of_relation"]


_SQL_PARAMETER_RE = re.compile(
    r"<\s*(?:"
    r"Parameters\s*\.\s*[^<>]+"
    r"|\[Parameters\]\s*\.\s*\[[^\]]*\]"
    r")\s*>",
    flags=re.IGNORECASE,
)


def formula_refs(formula: Optional[str]) -> List[str]:
    """Return unique bracketed field references in order of first appearance.

    String literals and comments are skipped. A parameter reference of the form
    ``[Parameters].[Name]`` does not contribute either bracketed component.
    """
    if not isinstance(formula, str) or not formula:
        return []

    refs: List[str] = []
    seen: Set[str] = set()
    length = len(formula)
    index = 0

    while index < length:
        char = formula[index]

        if char in ("'", '"'):
            quote = char
            index += 1
            while index < length:
                current = formula[index]
                if current == "\\" and index + 1 < length:
                    index += 2
                    continue
                if current == quote:
                    if index + 1 < length and formula[index + 1] == quote:
                        index += 2
                        continue
                    index += 1
                    break
                index += 1
            continue

        if formula.startswith("//", index):
            newline = formula.find("\n", index + 2)
            index = length if newline == -1 else newline + 1
            continue

        if formula.startswith("/*", index):
            end = formula.find("*/", index + 2)
            index = length if end == -1 else end + 2
            continue

        if char == "[":
            end = formula.find("]", index + 1)
            if end == -1:
                break

            name = formula[index + 1 : end]
            if name.strip().casefold() == "parameters":
                parameter_end = _parameter_reference_end(formula, end + 1)
                if parameter_end is not None:
                    index = parameter_end
                    continue

            if name and name not in seen:
                seen.add(name)
                refs.append(name)
            index = end + 1
            continue

        index += 1

    return refs


def _parameter_reference_end(formula: str, start: int) -> Optional[int]:
    """Return the end of a parameter's second bracket, if it is present."""
    length = len(formula)
    index = start

    while index < length and formula[index].isspace():
        index += 1
    if index >= length or formula[index] != ".":
        return None

    index += 1
    while index < length and formula[index].isspace():
        index += 1
    if index >= length or formula[index] != "[":
        return None

    end = formula.find("]", index + 1)
    return None if end == -1 else end + 1


def tables_of_relation(relation: Optional[Dict[str, Any]]) -> List[str]:
    """Extract physical table names from a datasource relation tree."""
    if not isinstance(relation, dict):
        return []

    relation_type = relation.get("type")

    if relation_type == "table":
        table = relation.get("table")
        if not isinstance(table, str) or not table:
            return []
        cleaned = table.replace("[", "").replace("]", "").replace('"', "")
        return [cleaned] if cleaned else []

    if relation_type == "custom_sql":
        sql = relation.get("sql")
        if not isinstance(sql, str) or not sql:
            return []
        return _tables_from_sql(sql)

    if relation_type == "join":
        join = relation.get("join")
        if not isinstance(join, dict):
            return []
        return tables_of_relation(join.get("left")) + tables_of_relation(
            join.get("right")
        )

    if relation_type == "union":
        parts = relation.get("parts") or relation.get("relations") or []
        if not isinstance(parts, (list, tuple)):
            return []
        tables: List[str] = []
        for part in parts:
            tables.extend(tables_of_relation(part))
        return tables

    return []


def _tables_from_sql(sql: str) -> List[str]:
    """Parse custom SQL and return unique, non-CTE table references."""
    try:
        prepared_sql = _SQL_PARAMETER_RE.sub("1", sql)
        statement = sqlglot.parse_one(prepared_sql)
        if statement is None:
            return []

        cte_names: Set[str] = set()
        for cte in statement.find_all(exp.CTE):
            alias = cte.alias
            if alias:
                cte_names.add(alias.casefold())

        tables: List[str] = []
        seen: Set[str] = set()

        for table in statement.find_all(exp.Table):
            name = table.name
            if not name:
                continue

            schema = table.db
            if not schema and name.casefold() in cte_names:
                continue

            full_name = "{}.{}".format(schema, name) if schema else name
            if full_name not in seen:
                seen.add(full_name)
                tables.append(full_name)

        return tables
    except Exception:
        return []
