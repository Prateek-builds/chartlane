# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Token definitions and tokenizer for the formula language."""

from dataclasses import dataclass
from typing import Any, List, Tuple

from .errors import FormulaError


_KEYWORDS = {
    "IF",
    "THEN",
    "ELSEIF",
    "ELSE",
    "END",
    "CASE",
    "WHEN",
    "AND",
    "OR",
    "NOT",
    "IN",
    "TRUE",
    "FALSE",
    "NULL",
}
_COMPARISON_OPERATORS = {"=", "!=", "<", "<=", ">", ">="}
_LOD_KINDS = {"FIXED", "INCLUDE", "EXCLUDE"}


@dataclass(frozen=True)
class _Token:
    kind: str
    value: Any
    pos: int
    end: int


def _scan_bracket(formula: str, start: int) -> Tuple[str, int]:
    """Scan a bracketed name, returning its decoded value and the next offset."""
    chars: List[str] = []
    i = start + 1
    while i < len(formula):
        char = formula[i]
        if char == "]":
            if i + 1 < len(formula) and formula[i + 1] == "]":
                chars.append("]")
                i += 2
                continue
            return "".join(chars), i + 1
        chars.append(char)
        i += 1
    raise FormulaError("Unterminated bracketed field reference", start)


def _scan_string(formula: str, start: int) -> Tuple[str, int]:
    """Scan a quoted string, decoding doubled and backslash-escaped quotes."""
    quote = formula[start]
    chars: List[str] = []
    i = start + 1
    while i < len(formula):
        char = formula[i]
        if char == "\\" and i + 1 < len(formula) and formula[i + 1] == quote:
            chars.append(quote)
            i += 2
            continue
        if char == quote:
            if i + 1 < len(formula) and formula[i + 1] == quote:
                chars.append(quote)
                i += 2
                continue
            return "".join(chars), i + 1
        chars.append(char)
        i += 1
    raise FormulaError("Unterminated string literal", start)


def _tokenize(formula: str) -> List[_Token]:
    tokens: List[_Token] = []
    i = 0
    length = len(formula)

    while i < length:
        char = formula[i]

        if char.isspace():
            i += 1
            continue

        if char == "/" and i + 1 < length and formula[i + 1] == "/":
            i += 2
            while i < length and formula[i] not in "\r\n":
                i += 1
            continue

        if char == "/" and i + 1 < length and formula[i + 1] == "*":
            start = i
            close = formula.find("*/", i + 2)
            if close < 0:
                raise FormulaError("Unterminated block comment", start)
            i = close + 2
            continue

        if char == "[":
            value, end = _scan_bracket(formula, i)
            tokens.append(_Token("FIELD", value, i, end))
            i = end
            continue

        if char in "'\"":
            value, end = _scan_string(formula, i)
            tokens.append(_Token("STRING", value, i, end))
            i = end
            continue

        if char == "#":
            start = i
            close = formula.find("#", i + 1)
            if close < 0:
                raise FormulaError("Unterminated date literal", start)
            tokens.append(_Token("DATE", formula[i + 1 : close], start, close + 1))
            i = close + 1
            continue

        if char.isdigit() or (
            char == "." and i + 1 < length and formula[i + 1].isdigit()
        ):
            start = i
            is_float = False

            if char == ".":
                is_float = True
                i += 1
                while i < length and formula[i].isdigit():
                    i += 1
            else:
                while i < length and formula[i].isdigit():
                    i += 1
                if i < length and formula[i] == ".":
                    is_float = True
                    i += 1
                    while i < length and formula[i].isdigit():
                        i += 1

            if i < length and formula[i] in "eE":
                exponent_pos = i
                j = i + 1
                if j < length and formula[j] in "+-":
                    j += 1
                if j >= length or not formula[j].isdigit():
                    raise FormulaError("Invalid exponent in number", exponent_pos)
                i = j
                while i < length and formula[i].isdigit():
                    i += 1
                is_float = True

            text = formula[start:i]
            value = float(text) if is_float else int(text)
            tokens.append(_Token("NUMBER", value, start, i))
            continue

        if char.isalpha() or char == "_":
            start = i
            i += 1
            while i < length and (formula[i].isalnum() or formula[i] == "_"):
                i += 1
            upper = formula[start:i].upper()
            kind = upper if upper in _KEYWORDS else "WORD"
            tokens.append(_Token(kind, upper, start, i))
            continue

        two = formula[i : i + 2]
        if two in {"==", "!=", "<>", "<=", ">="}:
            value = "=" if two == "==" else "!=" if two == "<>" else two
            tokens.append(_Token("OP", value, i, i + 2))
            i += 2
            continue

        if char in "=<>":
            tokens.append(_Token("OP", char, i, i + 1))
            i += 1
            continue

        if char in "+-*/%^":
            tokens.append(_Token("OP", char, i, i + 1))
            i += 1
            continue

        if char in "(),:{}.":
            tokens.append(_Token(char, char, i, i + 1))
            i += 1
            continue

        raise FormulaError("Unexpected character {!r}".format(char), i)

    tokens.append(_Token("EOF", None, length, length))
    return tokens
