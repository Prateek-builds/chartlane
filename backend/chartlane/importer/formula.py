# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference renaming for Tableau calculation formulas."""

from typing import Mapping, Optional, Tuple


def _read_ref(text: str, start: int) -> Optional[Tuple[int, str]]:
    """Read a reference starting at ``start``, returning its end and unescaped name."""
    chars = []
    i = start + 1
    while i < len(text):
        if text[i] == "]":
            if i + 1 < len(text) and text[i + 1] == "]":
                chars.append("]")
                i += 2
                continue
            return i + 1, "".join(chars)
        chars.append(text[i])
        i += 1
    return None


def _skip_string(text: str, start: int) -> int:
    quote = text[start]
    i = start + 1
    while i < len(text):
        if text[i] == "\\":
            i = min(i + 2, len(text))
        elif text[i] == quote:
            if i + 1 < len(text) and text[i + 1] == quote:
                i += 2
            else:
                return i + 1
        else:
            i += 1
    return len(text)


def _make_ref(name: str) -> str:
    return "[" + name.replace("]", "]]") + "]"


def rename_refs(
    formula: str,
    mapping: Mapping[str, str],
    param_mapping: Mapping[str, str],
) -> str:
    """Rename known field and parameter references without altering other text."""
    out = []
    i = 0
    size = len(formula)

    while i < size:
        char = formula[i]

        if char in ("'", '"'):
            end = _skip_string(formula, i)
            out.append(formula[i:end])
            i = end
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "/":
            end = i + 2
            while end < size and formula[end] not in "\r\n":
                end += 1
            out.append(formula[i:end])
            i = end
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "*":
            close = formula.find("*/", i + 2)
            end = size if close < 0 else close + 2
            out.append(formula[i:end])
            i = end
            continue

        if char == "[":
            first = _read_ref(formula, i)
            if first is not None:
                first_end, first_name = first

                if (
                    first_end + 1 < size
                    and formula[first_end] == "."
                    and formula[first_end + 1] == "["
                ):
                    second = _read_ref(formula, first_end + 1)
                    if second is not None:
                        second_end, second_name = second
                        replacement = None
                        if first_name == "Parameters":
                            if second_name in param_mapping:
                                replacement = param_mapping[second_name]
                        elif second_name in mapping:
                            replacement = mapping[second_name]

                        if replacement is None:
                            out.append(formula[i:second_end])
                        else:
                            out.append(formula[i:first_end])
                            out.append(".")
                            out.append(_make_ref(replacement))
                        i = second_end
                        continue

                if first_name in mapping:
                    out.append(_make_ref(mapping[first_name]))
                elif first_name in param_mapping:
                    out.append(_make_ref(param_mapping[first_name]))
                else:
                    out.append(formula[i:first_end])
                i = first_end
                continue

        out.append(char)
        i += 1

    return "".join(out)
