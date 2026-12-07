# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Identity, counting, upload, and cleanup helpers for the data store."""
import os
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

from chartlane.data.engine import Engine


_DEMO_ID = "ds_sample_sales"


def home() -> Path:
    """Return the ChartLane home directory, creating it when first needed."""
    path = Path(os.environ.get("CHARTLANE_HOME", "~/.chartlane")).expanduser()
    path.mkdir(parents=True, exist_ok=True)
    return path


def _quote_identifier(name: str) -> str:
    return '"%s"' % str(name).replace('"', '""')


def _sql_literal(value: Any) -> str:
    return "'%s'" % str(value).replace("'", "''")


def _slug(name: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "_", str(name).strip().lower())
    return value.strip("_") or "data"


def _existing_tables(cursor: Any) -> Set[str]:
    rows = cursor.execute("SELECT table_name FROM duckdb_tables()").fetchall()
    return {str(row[0]).lower() for row in rows}


def _new_identity(
    name: str, records: List[Dict[str, Any]], cursor: Any = None
) -> Tuple[str, str]:
    used = {_DEMO_ID}
    for record in records:
        for key in ("id", "table"):
            value = record.get(key)
            if value:
                used.add(str(value).lower())
    if cursor is not None:
        used.update(_existing_tables(cursor))

    base = "ds_" + _slug(name)
    suffix = 1
    while True:
        candidate = base if suffix == 1 else "%s_%d" % (base, suffix)
        if candidate not in used:
            return candidate, candidate
        suffix += 1


def _count_table(cursor: Any, table: str) -> int:
    row = cursor.execute(
        "SELECT COUNT(*) FROM %s" % _quote_identifier(table)
    ).fetchone()
    return int(row[0])


def _count_engine(engine: Engine) -> int:
    _, rows = engine.execute("SELECT COUNT(*) FROM %s" % engine.relation)
    return int(rows[0][0])


def _close_cursor(cursor: Any) -> None:
    if cursor is not None:
        try:
            cursor.close()
        except Exception:
            pass


def _close_engine(engine: Any) -> None:
    if engine is None:
        return
    try:
        duckdb_connection = getattr(engine, "_duckdb_connection", None)
        if duckdb_connection is not None:
            duckdb_connection.close()
            return
        sqlalchemy_engine = getattr(engine, "sa_engine", None)
        if sqlalchemy_engine is not None:
            dispose = getattr(sqlalchemy_engine, "dispose", None)
            if callable(dispose):
                dispose()
            else:
                close = getattr(sqlalchemy_engine, "close", None)
                if callable(close):
                    close()
    except Exception:
        pass


def _unlink(path: Path) -> None:
    try:
        path.unlink()
    except OSError:
        pass


def _write_upload_file(data: bytes, extension: str) -> Path:
    upload_directory = home() / "uploads"
    upload_directory.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(
        prefix="upload_", suffix=extension, dir=str(upload_directory)
    )
    path = Path(name)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
    except Exception:
        _unlink(path)
        raise
    return path


def interpret_excel(raw: Any) -> Any:
    """The Data Interpreter: turn a sheet read without a header into a clean table.

    Skips title rows above the header (the first row that is filled across most of the sheet's width), fills the cells of
    a merged header (a header cell left blank to the right of a filled one repeats it, numbered), drops empty rows and
    columns, and names unnamed columns "Column N"."""
    import pandas as pd

    frame = raw.dropna(how="all").dropna(axis=1, how="all")
    if frame.empty:
        return frame
    counts = frame.notna().sum(axis=1)
    widest = int(counts.max())
    threshold = max(1, int(widest * 0.6 + 0.999))
    header_position = next(i for i, count in enumerate(counts.tolist()) if count >= threshold)
    header = frame.iloc[header_position]
    body = frame.iloc[header_position + 1:]
    names: list = []
    last = None
    seen: dict = {}
    for index, value in enumerate(header.tolist(), start=1):
        if pd.isna(value) or str(value).strip() == "":
            name = ("%s %d" % (last, seen.get(last, 1) + 1)) if last else "Column %d" % index
            if last:
                seen[last] = seen.get(last, 1) + 1
        else:
            name = str(value).strip()
            last = name
        names.append(name)
    unique: list = []
    used: dict = {}
    for name in names:
        count = used.get(name, 0)
        used[name] = count + 1
        unique.append(name if count == 0 else "%s_%d" % (name, count + 1))
    body = body.copy()
    body.columns = unique
    return body.reset_index(drop=True).infer_objects()


def _load_upload(cursor: Any, path: Path, extension: str, table: str, interpreter: bool = False) -> None:
    relation = _quote_identifier(table)
    if extension in (".csv", ".tsv", ".txt"):
        source = "read_csv_auto(%s)" % _sql_literal(path)
    elif extension == ".parquet":
        source = "read_parquet(%s)" % _sql_literal(path)
    elif extension in (".json", ".ndjson"):
        source = "read_json_auto(%s)" % _sql_literal(path)
    elif extension == ".xlsx":
        import pandas as pd

        if interpreter:
            frame = interpret_excel(pd.read_excel(str(path), engine="openpyxl", sheet_name=0, header=None))
        else:
            frame = pd.read_excel(str(path), engine="openpyxl", sheet_name=0)
        view_name = "__chartlane_xlsx_%s" % uuid.uuid4().hex
        cursor.register(view_name, frame)
        try:
            cursor.execute(
                "CREATE OR REPLACE TABLE %s AS SELECT * FROM %s"
                % (relation, _quote_identifier(view_name))
            )
        finally:
            try:
                cursor.unregister(view_name)
            except Exception:
                pass
        return
    else:
        raise ValueError("unsupported upload extension: %s" % extension)

    cursor.execute(
        "CREATE OR REPLACE TABLE %s AS SELECT * FROM %s" % (relation, source)
    )
