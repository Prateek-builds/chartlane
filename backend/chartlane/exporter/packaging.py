# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Conversion of ChartLane's Parquet extract cache back to Tableau Hyper files."""

import json
import os
import tempfile
from pathlib import Path
from typing import Any, List, Mapping, Tuple


def _datasource_name(datasource: Mapping[str, Any]) -> str:
    return str(
        datasource.get("name")
        or datasource.get("caption")
        or datasource.get("id")
        or "Datasource"
    )


def _as_text(value: Any) -> Any:
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (dict, list, tuple)):
        try:
            return json.dumps(value, sort_keys=True, default=str)
        except (TypeError, ValueError):
            pass
    return str(value)


def _hyper_type(arrow_type: Any, SqlType: Any) -> Tuple[Any, bool]:
    """Return a Hyper SQL type and whether values must be converted to text."""
    import pyarrow as pa

    if pa.types.is_dictionary(arrow_type):
        arrow_type = arrow_type.value_type
    if pa.types.is_null(arrow_type):
        return SqlType.text(), False
    if pa.types.is_boolean(arrow_type):
        return SqlType.bool(), False
    if pa.types.is_unsigned_integer(arrow_type):
        if arrow_type.bit_width <= 16:
            return SqlType.int(), False
        if arrow_type.bit_width <= 32:
            return SqlType.big_int(), False
        return SqlType.numeric(20, 0), False
    if pa.types.is_integer(arrow_type):
        if arrow_type.bit_width <= 16:
            return SqlType.small_int(), False
        if arrow_type.bit_width <= 32:
            return SqlType.int(), False
        return SqlType.big_int(), False
    if pa.types.is_floating(arrow_type):
        return SqlType.double(), False
    if pa.types.is_decimal(arrow_type):
        precision = arrow_type.precision
        scale = arrow_type.scale
        if 1 <= precision <= 38 and 0 <= scale <= precision:
            return SqlType.numeric(precision, scale), False
        return SqlType.text(), True
    if pa.types.is_string(arrow_type) or pa.types.is_large_string(arrow_type):
        return SqlType.text(), False
    if (
        pa.types.is_binary(arrow_type)
        or pa.types.is_large_binary(arrow_type)
        or pa.types.is_fixed_size_binary(arrow_type)
    ):
        return SqlType.bytes(), False
    if pa.types.is_date32(arrow_type) or pa.types.is_date64(arrow_type):
        return SqlType.date(), False
    if pa.types.is_timestamp(arrow_type):
        if arrow_type.tz:
            factory = getattr(SqlType, "timestamp_tz", None)
            if factory is None:
                return SqlType.text(), True
            return factory(), False
        return SqlType.timestamp(), False
    if pa.types.is_time32(arrow_type) or pa.types.is_time64(arrow_type):
        return SqlType.time(), False
    if pa.types.is_duration(arrow_type):
        factory = getattr(SqlType, "interval", None)
        if factory is not None:
            return factory(), False
    return SqlType.text(), True


def _parquet_to_hyper(parquet_source: Any) -> bytes:
    """Create a temporary Extract.Extract Hyper database and return its bytes."""
    import pyarrow.parquet as pq
    from tableauhyperapi import (
        Connection,
        CreateMode,
        HyperProcess,
        Inserter,
        SchemaName,
        SqlType,
        TableDefinition,
        TableName,
        Telemetry,
    )

    table = pq.read_table(parquet_source)
    if table.num_columns == 0:
        raise ValueError("A Parquet extract must contain at least one column")

    sql_types = []
    text_columns = []
    for index in range(table.num_columns):
        sql_type, as_text = _hyper_type(table.schema.field(index).type, SqlType)
        sql_types.append(sql_type)
        text_columns.append(as_text)

    values = []
    for index in range(table.num_columns):
        column_values = table.column(index).to_pylist()
        if text_columns[index]:
            column_values = [_as_text(value) for value in column_values]
        values.append(column_values)
    rows = list(zip(*values))

    with tempfile.TemporaryDirectory(prefix="chartlane-hyper-export-") as directory:
        hyper_path = Path(directory) / "Extract.hyper"
        with HyperProcess(
            telemetry=Telemetry.DO_NOT_SEND_USAGE_DATA_TO_TABLEAU
        ) as process:
            with Connection(
                endpoint=process.endpoint,
                database=os.fspath(hyper_path),
                create_mode=CreateMode.CREATE_AND_REPLACE,
            ) as connection:
                create_schema = getattr(
                    connection.catalog, "create_schema_if_not_exists", None
                )
                if create_schema is not None:
                    create_schema(SchemaName("Extract"))
                else:
                    connection.execute_command(
                        'CREATE SCHEMA IF NOT EXISTS "Extract"'
                    )
                definition = TableDefinition(
                    table_name=TableName("Extract", "Extract"),
                    columns=[
                        TableDefinition.Column(
                            str(table.schema.field(index).name), sql_types[index]
                        )
                        for index in range(table.num_columns)
                    ],
                )
                connection.catalog.create_table(definition)
                with Inserter(connection, definition) as inserter:
                    inserter.add_rows(rows)
                    inserter.execute()
        return hyper_path.read_bytes()


def hyper_extract_files(
    workbook: Mapping[str, Any], ctx: Any
) -> List[Tuple[str, bytes]]:
    """Return package paths and Hyper bytes for every cached Parquet extract."""
    pending = []
    for datasource in workbook.get("datasources") or []:
        extract = datasource.get("extract") or {}
        if extract.get("parquet"):
            pending.append((datasource, extract))
    if not pending:
        return []

    reason = ""
    try:
        from chartlane.importer import hyper as hyper_importer

        supported = bool(hyper_importer.available())
    except Exception as exc:
        supported = False
        reason = str(exc)

    if not supported:
        for datasource, _ in pending:
            message = (
                "Hyper conversion is unavailable; the Parquet extract was not "
                "included in the TWBX"
            )
            if reason:
                message += ": " + reason
            ctx.note(
                "datasource",
                _datasource_name(datasource),
                "amber",
                "hyper_unavailable",
                message,
            )
        return []

    files: List[Tuple[str, bytes]] = []
    for datasource, extract in pending:
        ds_id = str(datasource.get("id") or "Extract")
        package_path = str(
            extract.get("hyper") or "Data/Extracts/%s.hyper" % ds_id
        ).replace("\\", "/")
        try:
            data = _parquet_to_hyper(extract["parquet"])
        except Exception as exc:
            ctx.note(
                "datasource",
                _datasource_name(datasource),
                "amber",
                "hyper_export_failed",
                "The Parquet extract could not be converted to Hyper: %s" % exc,
            )
            continue
        files.append((package_path, data))
    return files
