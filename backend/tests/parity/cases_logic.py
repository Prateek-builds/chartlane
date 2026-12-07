# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Logical functions, three-valued logic, comparison, IN, CASE, and type conversion (STR, INT, FLOAT)."""
import datetime as dt

from .case import E, R

D, T = dt.date, dt.datetime
N = [10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100]
X = [1.5, 2.5, None, 4.0, -1.5, 2.5, 2.5, None, 10.0, 20.0, 30.0, None]
B = [True, False, None, True, False, True, None, False, True, False, None, True]
GRP = list("AAAABBBBCCCC")

CASES = [
    # --- IF / ELSEIF / ELSE (a NULL test counts as not true)
    R("logic.if.true", "IF TRUE THEN 1 ELSE 2 END", 1, "integer"),
    R("logic.if.false_else", "IF FALSE THEN 1 ELSE 2 END", 2),
    R("logic.if.no_else_is_null", "IF FALSE THEN 1 END", None),
    R("logic.if.null_test_takes_else", "IF NULL THEN 1 ELSE 2 END", 2),
    R("logic.if.null_comparison_takes_else", "IF NULL = 1 THEN 'a' ELSE 'b' END", "b"),
    R("logic.if.elseif", "IF 1 > 2 THEN 'a' ELSEIF 2 > 1 THEN 'b' ELSE 'c' END", "b", "string"),
    R("logic.if.elseif_chain_else", "IF 1 > 2 THEN 'a' ELSEIF 2 > 3 THEN 'b' ELSE 'c' END", "c"),
    R("logic.if.first_true_wins", "IF 1 = 1 THEN 'a' ELSEIF 1 = 1 THEN 'b' END", "a"),
    R("logic.if.numeric_promotion", "IF TRUE THEN 1 ELSE 2.5 END", 1.0, "real"),
    R("logic.if.nested", "IF [N] > 0 THEN IF [N] > 20 THEN 'big' ELSE 'small' END ELSE 'none' END",
      ["small", "small", "big", "big", "small", "small", "none", "none", "small", "small", "small", "big"]),
    R("logic.if.field", "IF [N] >= 10 THEN 'hi' ELSE 'lo' END", ["hi", "hi", "hi", "hi", "lo", "hi", "lo", "lo", "lo", "lo", "lo", "hi"]),
    R("logic.if.boolean_field", "IF [B] THEN 1 ELSE 0 END", [1 if b else 0 for b in B]),
    R("logic.if.null_field_branch", "IF [N] > 0 THEN [X] END", [x if n > 0 else None for n, x in zip(N, X)]),
    E("logic.err.if_mixed_types", "IF TRUE THEN 1 ELSE 'a' END"),
    E("logic.err.if_missing_end", "IF TRUE THEN 1"),
    E("logic.err.if_non_boolean_test", "IF 1 THEN 2 END"),

    # --- CASE (simple form: compares one expression with each WHEN value)
    R("logic.case.match", "CASE [Grp] WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END", [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3], "integer"),
    R("logic.case.no_match_is_null", "CASE [Grp] WHEN 'A' THEN 'first' WHEN 'B' THEN 'second' END",
      ["first"] * 4 + ["second"] * 4 + [None] * 4),
    R("logic.case.null_value_matches_else", "CASE [Cat] WHEN 'x' THEN 1 ELSE 0 END", [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]),
    R("logic.case.first_match_wins", "CASE 1 WHEN 1 THEN 'a' WHEN 1 THEN 'b' END", "a"),
    R("logic.case.expression_subject", "CASE [N] % 2 WHEN 0 THEN 'even' ELSE 'odd' END",
      ["even", "even", "even", "even", "odd", "odd", "even", "odd", "odd", "odd", "odd", "even"], confirm=True),

    # --- IIF (4th argument is returned for an unknown/NULL test)
    R("logic.iif.true", "IIF(TRUE, 1, 2)", 1, "integer"),
    R("logic.iif.false", "IIF(FALSE, 1, 2)", 2),
    R("logic.iif.null_test_is_null", "IIF(NULL, 1, 2)", None),
    R("logic.iif.null_test_unknown", "IIF(NULL, 1, 2, 3)", 3),
    R("logic.iif.expression", "IIF(1 > 2, 'a', 'b')", "b"),
    R("logic.iif.field_unknown", "IIF([B], 'yes', 'no', 'maybe')", [{True: "yes", False: "no", None: "maybe"}[b] for b in B]),
    R("logic.iif.field_no_unknown", "IIF([B], 1, 0)", [None if b is None else int(b) for b in B]),

    # --- IFNULL ZN ISNULL
    R("logic.ifnull.null", "IFNULL(NULL, 5)", 5, "integer"),
    R("logic.ifnull.value", "IFNULL(3, 5)", 3),
    R("logic.ifnull.both_null", "IFNULL(NULL, NULL)", None),
    R("logic.ifnull.string", "IFNULL(NULL, 'a')", "a"),
    R("logic.ifnull.empty_string_is_not_null", "IFNULL('', 'a')", ""),
    R("logic.ifnull.field", "IFNULL([X], 0)", [0.0 if x is None else x for x in X]),
    R("logic.ifnull.date", "IFNULL([D], #1900-01-01#)",
      [D(2004, 4, 15), D(2004, 1, 1), D(2004, 12, 31), D(2005, 1, 1), D(2024, 2, 29), D(2023, 3, 15), D(2021, 1, 3), D(2020, 12, 31),
       D(1900, 1, 1), D(2024, 12, 30), D(2000, 2, 29), D(1999, 12, 31)]),
    E("logic.err.ifnull_mixed_types", "IFNULL([N], 'a')"),
    R("logic.zn.null", "ZN(NULL)", 0),
    R("logic.zn.value", "ZN(5)", 5),
    R("logic.zn.negative_real", "ZN(-2.5)", -2.5),
    R("logic.zn.field", "ZN([X])", [0.0 if x is None else x for x in X], "real"),
    R("logic.zn.arithmetic_with_null", "ZN([X]) + [N]", [n + (0 if x is None else x) for n, x in zip(N, X)]),
    R("logic.isnull.null", "ISNULL(NULL)", True, "boolean"),
    R("logic.isnull.empty_string", "ISNULL('')", False),
    R("logic.isnull.zero", "ISNULL(0)", False),
    R("logic.isnull.field", "ISNULL([X])", [x is None for x in X]),
    R("logic.isnull.not", "NOT ISNULL([X])", [x is not None for x in X]),

    # --- AND / OR / NOT (three-valued)
    R("logic.and.true_null", "TRUE AND NULL", None),
    R("logic.and.false_null", "FALSE AND NULL", False),
    R("logic.or.true_null", "TRUE OR NULL", True),
    R("logic.or.false_null", "FALSE OR NULL", None),
    R("logic.not.null", "NOT NULL", None),
    R("logic.not.true", "NOT TRUE", False),
    R("logic.and.precedence", "TRUE OR FALSE AND FALSE", True),
    R("logic.not.precedence", "NOT FALSE AND FALSE", False),
    R("logic.and.field", "[B] AND [N] > 5", [(None if b is None and n > 5 else (False if (b is False or n <= 5) else True)) for b, n in zip(B, N)]),
    R("logic.or.field", "[B] OR [N] > 5", [(True if (b is True or n > 5) else (None if b is None else False)) for b, n in zip(B, N)]),
    R("logic.not.field", "NOT [B]", [None if b is None else not b for b in B]),
    R("logic.lowercase_keywords", "true and not false", True),

    # --- comparison
    R("logic.cmp.lt", "1 < 2", True, "boolean"),
    R("logic.cmp.le", "2 <= 2", True),
    R("logic.cmp.gt", "2 > 3", False),
    R("logic.cmp.ge", "3 >= 3", True),
    R("logic.cmp.int_real_eq", "1 = 1.0", True),
    R("logic.cmp.ne", "1 <> 1", False),
    R("logic.cmp.null_eq_null", "NULL = NULL", None),
    R("logic.cmp.null_ne", "NULL <> 1", None),
    R("logic.cmp.field_null", "[X] > 2", [None if x is None else x > 2 for x in X]),
    E("logic.err.compare_number_string", "1 = 'a'"),

    # --- IN / NOT IN
    R("logic.in.hit", "3 IN (1, 2, 3)", True, "boolean"),
    R("logic.in.miss", "4 IN (1, 2, 3)", False),
    R("logic.in.null_left", "NULL IN (1, 2)", None),
    R("logic.not_in.hit", "5 NOT IN (1, 2)", True),
    R("logic.in.strings_case_sensitive", "'a' IN ('A')", False),
    R("logic.in.field", "[Grp] IN ('A', 'C')", [g in "AC" for g in GRP]),
    R("logic.in.field_null_value", "[Cat] IN ('x')", [True, False, True, False, True, False, True, False, True, False, True, None]),

    # --- STR INT FLOAT
    R("type.str.int", "STR(3)", "3", "string"),
    R("type.str.negative", "STR(-2)", "-2"),
    R("type.str.real", "STR(3.5)", "3.5"),
    R("type.str.whole_real", "STR(3.0)", "3", confirm=True),
    R("type.str.bool", "STR(TRUE)", "true", confirm=True),
    R("type.str.date", "STR(#2004-04-15#)", "2004-04-15", confirm=True),
    R("type.str.datetime", "STR(#2004-04-15 14:52:40#)", "2004-04-15 14:52:40", confirm=True),
    R("type.str.string", "STR('abc')", "abc"),
    R("type.str.null", "STR(NULL)", None),
    R("type.str.field", "STR([N])", [str(n) for n in N]),
    R("type.int.truncate_positive", "INT(3.9)", 3, "integer"),
    R("type.int.truncate_negative", "INT(-3.9)", -3),
    R("type.int.half", "INT(3.5)", 3),
    R("type.int.from_string", "INT('42')", 42),
    R("type.int.from_decimal_string", "INT('3.7')", 3, confirm=True),
    R("type.int.from_bad_string", "INT('abc')", None, confirm=True),
    R("type.int.from_true", "INT(TRUE)", 1),
    R("type.int.from_false", "INT(FALSE)", 0),
    R("type.int.null", "INT(NULL)", None),
    R("type.int.field", "INT([X])", [None if x is None else int(x) for x in X]),
    R("type.float.from_string", "FLOAT('3.14')", 3.14, "real"),
    R("type.float.from_int", "FLOAT(3)", 3.0, "real"),
    R("type.float.from_bad_string", "FLOAT('abc')", None, confirm=True),
    R("type.float.null", "FLOAT(NULL)", None),
    R("type.float.division", "FLOAT([N]) / 4", [n / 4 for n in N]),
]
