# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Large tuple selections without the cost of parsing them: a marker is expanded to text after the dialect render.

A Keep Only / Exclude over thousands of marks is thousands of `(a = x AND b = y) OR ...` clauses. Parsed, rewritten and printed
node by node by the dialect renderer that costs about 1 s per 1,000 pairs. For a database dialect the compiler therefore emits
ONE function call instead, `CHARTLANE_TUPLES('<base64 json>', field expression, ...)`; the renderer carries it through untouched (it
is a single node with a single string literal) and `expand` writes the clauses as text for the target dialect.
The payload is base64 so no dialect's string escaping can alter it.
"""
import base64
import json
import re
from typing import Any, List, Optional, Tuple

MARKER = "CHARTLANE_TUPLES"
THRESHOLD = 200            # fewer tuples than this are built as ordinary expressions
_CHUNK = 50                # clauses per parenthesised group, so no database sees one huge flat OR list

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DATETIME = re.compile(r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?$")


def encode(types: List[str], rows: List[list], exclude: bool) -> str:
    payload = json.dumps({"types": types, "rows": rows, "exclude": bool(exclude)}, default=str, separators=(",", ":"))
    return base64.b64encode(payload.encode("utf-8")).decode("ascii")


def _string(value: str, dialect: str) -> str:
    text = value.replace("'", "''")
    if dialect == "mysql":
        text = text.replace("\\", "\\\\")       # MySQL treats a backslash in a string literal as an escape
    return "'" + text + "'"


def _literal(value: Any, type_name: str, dialect: str) -> str:
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("A tuple value cannot be NaN or infinite")
        return repr(value)
    text = str(value)
    if type_name == "date" and _DATE.match(text.strip()):
        return "DATE '%s'" % text.strip()
    if type_name == "datetime":
        stripped = text.strip().replace("T", " ")
        if _DATETIME.match(stripped):
            return "TIMESTAMP '%s'" % stripped
        if _DATE.match(stripped):
            return "TIMESTAMP '%s 00:00:00'" % stripped
    return _string(text, dialect)


def expand_one(payload: str, field_sql: List[str], dialect: str) -> str:
    data = json.loads(base64.b64decode(payload).decode("utf-8"))
    types, rows, exclude = data["types"], data["rows"], data["exclude"]
    if len(types) != len(field_sql):
        raise ValueError("A tuple selection lists %d fields but %d expressions" % (len(types), len(field_sql)))
    seen, clauses = set(), []
    for row in rows:
        key = json.dumps(row, default=str)
        if key in seen:
            continue
        seen.add(key)
        parts = []
        for sql, type_name, value in zip(field_sql, types, row):
            if value is None:
                parts.append("%s IS NULL" % sql)
            else:
                parts.append("(%s = %s AND %s IS NOT NULL)" % (sql, _literal(value, type_name, dialect), sql))
        clauses.append("(" + " AND ".join(parts) + ")")
    if not clauses:
        return "TRUE" if exclude else "FALSE"
    groups = ["(" + " OR ".join(clauses[i:i + _CHUNK]) + ")" for i in range(0, len(clauses), _CHUNK)]
    body = "(" + " OR ".join(groups) + ")"
    return "(NOT %s)" % body if exclude else body


def _scanner(dialect: str):
    """Quoted strings / identifiers (skipped) or the marker; MySQL strings also have backslash escapes."""
    single = r"'(?:[^'\\]|\\.|'')*'" if dialect == "mysql" else r"'(?:[^']|'')*'"
    return re.compile(single + r'|"(?:[^"]|"")*"|`[^`]*`|\b%s\s*\(' % MARKER, re.IGNORECASE | re.DOTALL)


def _split_arguments(text: str, start: int, dialect: str) -> Tuple[List[str], int]:
    """The top-level comma separated arguments of the call whose '(' is just before `start`, and the index after its ')'."""
    scanner = re.compile(
        (r"'(?:[^'\\]|\\.|'')*'" if dialect == "mysql" else r"'(?:[^']|'')*'") + r'|"(?:[^"]|"")*"|`[^`]*`|[(),]',
        re.DOTALL,
    )
    arguments, depth, begin, position = [], 1, start, start
    while True:
        match = scanner.search(text, position)
        if match is None:
            raise ValueError("Unbalanced CHARTLANE_TUPLES call")
        token = match.group()
        position = match.end()
        if token == "(":
            depth += 1
        elif token == ")":
            depth -= 1
            if depth == 0:
                arguments.append(text[begin:match.start()].strip())
                return arguments, position
        elif token == "," and depth == 1:
            arguments.append(text[begin:match.start()].strip())
            begin = position


def expand(text: str, dialect: str) -> str:
    """Replace every CHARTLANE_TUPLES(...) marker in rendered SQL text by its clauses for `dialect`."""
    if MARKER not in text:
        return text
    scanner = _scanner(dialect)
    pieces, copied, position = [], 0, 0
    while True:
        match = scanner.search(text, position)
        if match is None:
            pieces.append(text[copied:])
            return "".join(pieces)
        if match.group()[0] in "'\"`":               # a string or quoted identifier: not a marker
            position = match.end()
            continue
        arguments, end = _split_arguments(text, match.end(), dialect)
        payload = arguments[0].strip()
        if len(payload) < 2 or payload[0] != "'" or payload[-1] != "'":
            raise ValueError("CHARTLANE_TUPLES needs a payload string")
        pieces.append(text[copied:match.start()])
        pieces.append(expand_one(payload[1:-1], arguments[1:], dialect))
        copied = position = end
