# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Scalar string functions for the calculation language."""
from typing import Dict

from chartlane.compiler.funcdef import FuncDef, reg, sql_template


FUNCS: Dict[str, FuncDef] = {}


def _left(args, ctx):
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
        "WHEN {1} <= 0 THEN '' "
        "ELSE SUBSTR({0}, 1, {1}) END",
        *args,
    )


def _right(args, ctx):
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
        "WHEN {1} <= 0 THEN '' "
        "ELSE SUBSTR({0}, GREATEST(LENGTH({0}) - {1} + 1, 1), {1}) END",
        *args,
    )


def _mid(args, ctx):
    if len(args) == 2:
        return sql_template(
            "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
            "ELSE SUBSTR({0}, GREATEST({1}, 1)) END",
            *args,
        )
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL OR {2} IS NULL THEN NULL "
        "WHEN {2} <= 0 THEN '' "
        "ELSE SUBSTR({0}, GREATEST({1}, 1), {2}) END",
        *args,
    )


def _find(args, ctx):
    if len(args) == 2:
        return sql_template(
            "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
            "ELSE STRPOS({0}, {1}) END",
            *args,
        )
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL OR {2} IS NULL THEN NULL "
        "WHEN STRPOS(SUBSTR({0}, GREATEST({2}, 1)), {1}) = 0 THEN 0 "
        "ELSE STRPOS(SUBSTR({0}, GREATEST({2}, 1)), {1}) "
        "+ GREATEST({2}, 1) - 1 END",
        *args,
    )


def _findnth(args, ctx):
    # Splitting on a non-empty delimiter gives occurrence_count + 1 pieces.
    # Joining the first n pieces reconstructs the prefix before occurrence n.
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL OR {2} IS NULL THEN NULL "
        "WHEN {2} <= 0 OR {1} = '' THEN 0 "
        "WHEN {2} >= ARRAY_LENGTH(STRING_TO_ARRAY({0}, {1})) THEN 0 "
        "ELSE LENGTH(ARRAY_TO_STRING("
        "(STRING_TO_ARRAY({0}, {1}))[1:{2}], {1})) + 1 END",
        *args,
    )


def _split(args, ctx):
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL OR {2} IS NULL THEN NULL "
        "WHEN {2} > 0 AND {2} <= ARRAY_LENGTH(STRING_TO_ARRAY({0}, {1})) "
        "THEN SPLIT_PART({0}, {1}, {2}) "
        "WHEN {2} < 0 "
        "AND ARRAY_LENGTH(STRING_TO_ARRAY({0}, {1})) + {2} + 1 >= 1 "
        "THEN SPLIT_PART("
        "{0}, {1}, ARRAY_LENGTH(STRING_TO_ARRAY({0}, {1})) + {2} + 1) "
        "ELSE '' END",
        *args,
    )


def _proper(args, ctx):
    # INITCAP does not treat every required boundary alike. Add a temporary
    # marker and a real space after punctuation and whitespace so the
    # following letter starts a new word, then remove only the inserted
    # marker-and-space sequence. Digits remain part of the current word: a
    # letter following a digit must not be capitalized merely because of that
    # digit. The global option is needed because DuckDB otherwise replaces
    # only the first regular-expression match. Original separators, including
    # original spaces, are retained.
    # DuckDB's INITCAP returns NULL for an empty string; an empty input should
    # remain an empty string while a NULL input must remain NULL.
    built = sql_template(
        "CASE WHEN {0} IS NULL THEN NULL "
        "WHEN {0} = '' THEN '' "
        "ELSE REPLACE("
        "INITCAP(REGEXP_REPLACE("
        "{0}, '([^\\p{L}\\p{N}])', '\\1' || CHR(1) || ' ', 'g'"
        ")), CHR(1) || ' ', '') END",
        *args,
    )
    built.add_comments(["chartlane:proper"])   # the dialect adapters swap this expansion for INITCAP where it is exact
    return built


reg(
    FUNCS,
    "LEFT",
    "String",
    "LEFT(string, num_chars)",
    "Returns the requested number of characters from the start of a string.",
    2,
    2,
    "string",
    _left,
)
reg(
    FUNCS,
    "RIGHT",
    "String",
    "RIGHT(string, num_chars)",
    "Returns the requested number of characters from the end of a string.",
    2,
    2,
    "string",
    _right,
)
reg(
    FUNCS,
    "MID",
    "String",
    "MID(string, start[, length])",
    "Returns a substring beginning at a 1-based start position.",
    2,
    3,
    "string",
    _mid,
)
reg(
    FUNCS,
    "LEN",
    "String",
    "LEN(string)",
    "Returns the number of characters in a string.",
    1,
    1,
    "integer",
    lambda args, ctx: sql_template("LENGTH({0})", *args),
)
reg(
    FUNCS,
    "UPPER",
    "String",
    "UPPER(string)",
    "Converts a string to uppercase.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("UPPER({0})", *args),
)
reg(
    FUNCS,
    "LOWER",
    "String",
    "LOWER(string)",
    "Converts a string to lowercase.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("LOWER({0})", *args),
)
reg(
    FUNCS,
    "TRIM",
    "String",
    "TRIM(string)",
    "Removes leading and trailing spaces, leaving other whitespace unchanged.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("TRIM({0}, ' ')", *args),
)
reg(
    FUNCS,
    "LTRIM",
    "String",
    "LTRIM(string)",
    "Removes leading spaces, leaving other whitespace unchanged.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("LTRIM({0}, ' ')", *args),
)
reg(
    FUNCS,
    "RTRIM",
    "String",
    "RTRIM(string)",
    "Removes trailing spaces, leaving other whitespace unchanged.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("RTRIM({0}, ' ')", *args),
)
reg(
    FUNCS,
    "REPLACE",
    "String",
    "REPLACE(string, find, replacement)",
    "Replaces every occurrence of a substring with another string.",
    3,
    3,
    "string",
    lambda args, ctx: sql_template("REPLACE({0}, {1}, {2})", *args),
)
reg(
    FUNCS,
    "CONTAINS",
    "String",
    "CONTAINS(string, substring)",
    "Returns whether a string contains the specified substring.",
    2,
    2,
    "boolean",
    lambda args, ctx: sql_template("STRPOS({0}, {1}) > 0", *args),
)
reg(
    FUNCS,
    "STARTSWITH",
    "String",
    "STARTSWITH(string, substring)",
    "Returns whether a string starts with the specified substring.",
    2,
    2,
    "boolean",
    lambda args, ctx: sql_template(
        "SUBSTR(LTRIM({0}, ' '), 1, LENGTH({1})) = {1}", *args
    ),
)
reg(
    FUNCS,
    "ENDSWITH",
    "String",
    "ENDSWITH(string, substring)",
    "Returns whether a string ends with the specified substring.",
    2,
    2,
    "boolean",
    lambda args, ctx: sql_template(
        "SUBSTR(RTRIM({0}, ' '), "
        "LENGTH(RTRIM({0}, ' ')) - LENGTH({1}) + 1) = {1}",
        *args,
    ),
)
reg(
    FUNCS,
    "FIND",
    "String",
    "FIND(string, substring[, start])",
    "Returns the 1-based position of a substring, or 0 when it is absent.",
    2,
    3,
    "integer",
    _find,
)
reg(
    FUNCS,
    "FINDNTH",
    "String",
    "FINDNTH(string, substring, occurrence)",
    "Returns the 1-based position of the nth occurrence, or 0 when absent.",
    3,
    3,
    "integer",
    _findnth,
)
reg(
    FUNCS,
    "SPLIT",
    "String",
    "SPLIT(string, delimiter, token_number)",
    "Returns a token by position; negative positions count from the end.",
    3,
    3,
    "string",
    _split,
)
reg(
    FUNCS,
    "PROPER",
    "String",
    "PROPER(string)",
    "Capitalizes the first letter of each word and lowercases the rest.",
    1,
    1,
    "string",
    _proper,
)
reg(
    FUNCS,
    "SPACE",
    "String",
    "SPACE(num_spaces)",
    "Returns a string containing the requested number of spaces.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template(
        "CASE WHEN {0} IS NULL THEN NULL WHEN {0} <= 0 THEN '' "
        "ELSE REPEAT(' ', {0}) END",
        *args,
    ),
)
reg(
    FUNCS,
    "ASCII",
    "String",
    "ASCII(string)",
    "Returns the numeric code of the first character in a string.",
    1,
    1,
    "integer",
    lambda args, ctx: sql_template(
        "CASE WHEN {0} IS NULL OR {0} = '' THEN NULL "
        "ELSE ASCII({0}) END",
        *args,
    ),
)
reg(
    FUNCS,
    "CHAR",
    "String",
    "CHAR(character_code)",
    "Returns the character corresponding to a numeric character code.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("CHR({0})", *args),
)
reg(
    FUNCS,
    "REVERSE",
    "String",
    "REVERSE(string)",
    "Returns a string with its characters in reverse order.",
    1,
    1,
    "string",
    lambda args, ctx: sql_template("REVERSE({0})", *args),
)
