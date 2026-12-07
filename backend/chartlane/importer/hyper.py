# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Convert Tableau Hyper extracts to Parquet files."""

import importlib
import os
import shutil
import tempfile
from typing import Any, Dict, List, Optional


class HyperUnavailable(Exception):
    """The Hyper API or its native Hyper process is unavailable."""


def _reason(exc: BaseException) -> str:
    return str(exc) or exc.__class__.__name__


def _load_api() -> Any:
    """Import tableauhyperapi only when Hyper conversion is requested."""
    try:
        return importlib.import_module("tableauhyperapi")
    except ImportError as exc:
        raise HyperUnavailable(
            "tableauhyperapi is not installed or could not be imported: "
            + _reason(exc)
        ) from exc
    except OSError as exc:
        raise HyperUnavailable(
            "tableauhyperapi could not be loaded: " + _reason(exc)
        ) from exc


def available() -> bool:
    """True when the Hyper API can be imported (False e.g. on linux/arm64, where no wheel exists)."""
    try:
        _load_api()
    except HyperUnavailable:
        return False
    return True


def _plain_name(value: Any) -> str:
    """Return an unescaped name for Hyper name objects and simple test doubles."""
    if isinstance(value, str):
        return value

    unescaped = getattr(value, "_unescaped", None)
    if isinstance(unescaped, str):
        return unescaped

    name = getattr(value, "name", None)
    if name is not None and name is not value:
        return _plain_name(name)

    text = str(value)
    if len(text) >= 2 and text.startswith('"') and text.endswith('"'):
        return text[1:-1].replace('""', '"')
    return text


def _extract(connection: Any, out_dir: str, base: str) -> Dict[str, Any]:
    catalog = connection.catalog
    table_refs: List[Any] = []

    for schema in catalog.get_schema_names():
        schema_name = _plain_name(schema).lower()
        if schema_name == "information_schema" or schema_name.startswith("pg_"):
            continue
        table_refs.extend(catalog.get_table_names(schema))

    several = len(table_refs) > 1
    parquet: Optional[str] = None
    tables: List[Dict[str, Any]] = []

    for table in table_refs:
        table_name = _plain_name(table)
        table_sql = str(table)  # TableName.__str__ supplies escaped identifiers.
        definition = catalog.get_table_definition(table)
        columns = [
            {"name": _plain_name(column.name), "type": str(column.type)}
            for column in definition.columns
        ]
        rows = int(
            connection.execute_scalar_query(
                "SELECT COUNT(*) FROM " + table_sql
            )
        )

        filename = (
            "{}.{}.parquet".format(base, table_name)
            if several
            else "{}.parquet".format(base)
        )
        path = os.path.join(out_dir, filename)
        sql_path = path.replace("'", "''")
        connection.execute_command(
            "COPY (SELECT * FROM {}) TO '{}' WITH (FORMAT PARQUET)".format(
                table_sql, sql_path
            )
        )

        if parquet is None:
            parquet = path
        tables.append({"name": table_name, "rows": rows, "columns": columns})

    return {"parquet": parquet, "tables": tables}


def extract_path_to_parquet(
    hyper_path: str, out_dir: str, base: str
) -> Dict[str, Any]:
    """Extract a Hyper file on disk without loading its contents into memory."""
    api = _load_api()
    hyper_path = os.fspath(hyper_path)
    out_dir = os.fspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="chartlane-hyper-") as temp_dir:
        source_path = hyper_path
        if os.path.splitext(hyper_path)[1] != ".hyper":
            source_path = os.path.join(temp_dir, "input.hyper")
            shutil.copyfile(hyper_path, source_path)

        process_started = False
        try:
            process = api.HyperProcess(
                api.Telemetry.DO_NOT_SEND_USAGE_DATA_TO_TABLEAU,
                parameters={"log_dir": temp_dir},
            )
            with process as running_process:
                process_started = True
                with api.Connection(
                    endpoint=running_process.endpoint,
                    database=source_path,
                ) as connection:
                    return _extract(connection, out_dir, base)
        except HyperUnavailable:
            raise
        except Exception as exc:
            if not process_started:
                raise HyperUnavailable(
                    "tableauhyperapi HyperProcess could not start: "
                    + _reason(exc)
                ) from exc
            raise ValueError(
                "not a readable Hyper file: " + _reason(exc)
            ) from exc


def extract_to_parquet(
    hyper_bytes: bytes, out_dir: str, base: str
) -> Dict[str, Any]:
    """Write Hyper bytes to a temporary file and extract every user table."""
    with tempfile.TemporaryDirectory(prefix="chartlane-hyper-") as temp_dir:
        hyper_path = os.path.join(temp_dir, "input.hyper")
        with open(hyper_path, "wb") as stream:
            stream.write(hyper_bytes)
        return extract_path_to_parquet(hyper_path, out_dir, base)
