# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Turn a data source `model` (physical joins / unions of one logical table) into the custom SQL the engine runs (Sheet Spec v0.4)."""
from typing import Any, Callable, Dict, List, Optional, Tuple

from sqlglot import exp

from chartlane.data.model_sql import logical_sql

_CHARTLANE_TYPES = ("integer", "real", "string", "date", "datetime", "boolean")


def _relation_sql(table: Dict[str, Any], dialect: str) -> str:
    if table.get("custom_sql"):
        return "(%s) AS t" % table["custom_sql"]
    parts = str(table["table"]).split(".")
    node = exp.Table(this=exp.to_identifier(parts[-1], quoted=True), db=exp.to_identifier(parts[-2], quoted=True) if len(parts) > 1 else None)
    return node.sql(dialect=dialect)


def probe_columns(runner: Any, dialect: str) -> Callable[[dict], List[Tuple[str, str]]]:
    """columns_of(table) -> [(name, chartlane type)] by running a zero-row query of the table through `runner` (cached)."""
    cache: Dict[str, List[Tuple[str, str]]] = {}

    def columns_of(table: dict) -> List[Tuple[str, str]]:
        key = str(table.get("id"))
        if key not in cache:
            result = runner.execute("SELECT * FROM %s WHERE 1 = 0" % _relation_sql(table, dialect))
            types = list(getattr(result, "types", None) or [])
            cache[key] = [(str(name), types[i] if i < len(types) and types[i] in _CHARTLANE_TYPES else "string")
                          for i, name in enumerate(result.columns)]
        return cache[key]

    return columns_of


def model_custom_sql(datasource: dict, runner: Any, dialect: str) -> Optional[str]:
    """The SELECT of the data source's logical table (`datasource['logical']` or the first one), or None without a model."""
    model = datasource.get("model")
    if not isinstance(model, dict) or not model.get("logical"):
        return None
    logical_id = datasource.get("logical") or model["logical"][0]["id"]
    return logical_sql(model, logical_id, probe_columns(runner, dialect), dialect)
