# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Identifier parsing and quoting for table names."""
from typing import List, Optional


def _identifier_parts(name: str) -> List[str]:
    """Split a possibly qualified identifier, respecting SQL quoting."""
    value = str(name).strip()
    if not value:
        raise ValueError("table name must not be empty")

    parts: List[str] = []
    buffer: List[str] = []
    quote: Optional[str] = None
    index = 0
    while index < len(value):
        char = value[index]
        if quote is not None:
            if char == quote:
                if index + 1 < len(value) and value[index + 1] == quote:
                    buffer.append(char)
                    index += 2
                    continue
                quote = None
                index += 1
                continue
            buffer.append(char)
            index += 1
            continue

        if char in ('"', "`"):
            quote = char
            index += 1
            continue
        if char == ".":
            part = "".join(buffer).strip()
            if not part:
                raise ValueError("invalid qualified table name: %s" % name)
            parts.append(part)
            buffer = []
            index += 1
            continue
        buffer.append(char)
        index += 1

    if quote is not None:
        raise ValueError("unterminated quoted identifier: %s" % name)
    part = "".join(buffer).strip()
    if not part:
        raise ValueError("invalid qualified table name: %s" % name)
    parts.append(part)
    return parts


def _quote_table(name: str, dialect: str) -> str:
    quote = "`" if dialect == "mysql" else '"'
    quoted = []
    for part in _identifier_parts(name):
        quoted.append(quote + part.replace(quote, quote + quote) + quote)
    return ".".join(quoted)
