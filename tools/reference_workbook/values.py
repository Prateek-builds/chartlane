# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parse reference-workbook values and view CSV exports."""
import csv
import datetime as dt
import io
from pathlib import Path

_NULLS = {"", "null", "%null%"}
_US_DATETIMES = ("%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %H:%M:%S")


def _text(text):
    """Remove one export-padding space, preserving all other whitespace."""
    return text[:-1] if text.endswith(" ") else text


def _date(value):
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        return dt.datetime.strptime(value, "%m/%d/%Y").date()


def _datetime(value):
    try:
        return dt.datetime.fromisoformat(value)
    except ValueError:
        pass
    for fmt in _US_DATETIMES:
        try:
            return dt.datetime.strptime(value, fmt)
        except ValueError:
            pass
    try:  # a datetime exported at midnight may carry only the date
        d = _date(value)
        return dt.datetime(d.year, d.month, d.day)
    except ValueError:
        pass
    raise ValueError("unrecognised datetime: %r" % value)


def parse_value(text, ftype=None):
    """Convert one exported value, using ftype when supplied and guessing otherwise."""
    value = text.strip()
    if value.lower() in _NULLS:
        return None
    if value == "*":
        return "*"
    if ftype == "string":
        return _text(text)
    if ftype == "date":
        return _date(value)
    if ftype == "datetime":
        return _datetime(value)

    number = value.replace(",", "")
    if ftype == "integer":
        try:
            return int(number)
        except ValueError:
            return int(float(number))
    if ftype == "real":
        return float(number)
    if ftype == "boolean":
        if value.lower() in ("true", "false"):
            return value.lower() == "true"
        return _text(text)
    if ftype is not None:
        return _text(text)

    try:
        return int(number)
    except ValueError:
        pass
    try:
        return float(number)
    except ValueError:
        pass
    if value.lower() in ("true", "false"):
        return value.lower() == "true"
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        pass
    if len(value) > 10 and value[10] in (" ", "T"):
        try:
            return dt.datetime.fromisoformat(value)
        except ValueError:
            pass
    return _text(text)


def _sort_key(row):
    """Match the parity runner's dimension ordering, including None last."""
    return tuple(
        (v is None, "" if v is None else (int(v) if isinstance(v, bool) else v))
        for v in row[:-1]
    )


def read_view_csv(path, dims, ftype=None):
    """Read a view export as canonical (dimension values..., calculated value) rows."""
    path = Path(path)
    text = path.read_text(encoding="utf-8-sig")
    if not text:
        return []
    lines = text.splitlines()
    header_line = lines[0] if lines else ""
    delimiter = "\t" if "\t" in header_line and "," not in header_line else ","
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    header = next(reader, None)
    if not header:
        return []

    dim_indexes = [header.index(dim) for dim in dims]
    calc_index = len(header) - 1
    case_id = path.stem
    for i, name in enumerate(header):
        named_calc = name.startswith("Calculation_") or (case_id and case_id in name)
        if i not in dim_indexes and named_calc:
            calc_index = i
            break

    rows = []
    for record in reader:
        if not record:
            continue
        dim_values = tuple(parse_value(record[i]) for i in dim_indexes)
        rows.append(dim_values + (parse_value(record[calc_index], ftype),))
    return sorted(rows, key=_sort_key)
