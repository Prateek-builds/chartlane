# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Field metadata helpers for workbook authoring."""

import logging
from typing import Any, Dict

import chartlane.data.model_engine as model_engine
import chartlane.data.model_sql as model_sql
from chartlane.data.rel_graph import field_sources
from chartlane.data.run import RenderingEngine


def fields_with_sources(engine: Any, datasource: Dict[str, Any]) -> list:
    """Return engine fields annotated with their logical source table."""
    fields = engine.fields()
    model = datasource.get("model")
    logical = model.get("logical") if isinstance(model, dict) else None

    if not isinstance(logical, list) or not logical:
        return fields
    if not hasattr(engine, "runner") or not hasattr(engine, "target"):
        return fields

    try:
        if model.get("relationships"):
            columns_of = model_engine.probe_columns(engine.runner, engine.target)
            names = {field["name"] for field in fields}

            for logical_table in logical:
                sql = model_sql.logical_sql(
                    model,
                    logical_table["id"],
                    columns_of,
                    engine.target,
                )
                table_fields = RenderingEngine(
                    engine.runner,
                    engine.target,
                    custom_sql=sql,
                ).fields()

                for field in table_fields:
                    name = field["name"]
                    if name in names:
                        continue
                    fields.append(field)
                    names.add(name)

        sources = field_sources(datasource, engine.runner, engine.target)
        annotated = []
        for field in fields:
            copied = dict(field)
            name = copied["name"]
            if name in sources:
                copied["source"] = sources[name]
            annotated.append(copied)
        return annotated
    except Exception as error:
        logging.getLogger(__name__).warning(
            "field sources unavailable: %s", type(error).__name__
        )
        return fields
