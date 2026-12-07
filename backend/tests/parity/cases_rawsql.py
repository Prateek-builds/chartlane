# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pass-through functions RAWSQL_* (row level) and RAWSQLAGG_* (aggregate): the first argument is a SQL fragment in the
data source's own dialect with %1, %2 ... standing for the remaining arguments. They run on the database, so the Tableau
reference workbook (a CSV source) cannot evaluate them: tableau=False. The fragments below are written for DuckDB."""
import datetime as dt

from .case import E, R, V

N = [10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100]
CAT = ["x", "y", "x", "y", "x", "y", "x", "y", "x", "y", "x", None]
KW = dict(tableau=False)

CASES = [
    R("rawsql.int.two_args", 'RAWSQL_INT("%1 + %2", [N], 5)', [n + 5 for n in N], "integer", **KW),
    R("rawsql.int.reused_placeholder", 'RAWSQL_INT("%1 * %1", [N])', [n * n for n in N], **KW),
    R("rawsql.int.literal_arg", 'RAWSQL_INT("%1 + 1", 41)', 42, **KW),
    R("rawsql.int.single_quoted_sql", "RAWSQL_INT('%1 + 1', 41)", 42, **KW),
    R("rawsql.str.upper", 'RAWSQL_STR("UPPER(%1)", [Cat])', [None if c is None else c.upper() for c in CAT], "string", **KW),
    R("rawsql.str.argument_order", 'RAWSQL_STR("%2 || %1", [Cat], [Grp])', [None if c is None else g + c for c, g in zip(CAT, "AAAABBBBCCCC")], **KW),
    R("rawsql.str.string_literal_arg", 'RAWSQL_STR("%1 || \'!\'", \'it\'\'s\')', "it's!", **KW, confirm=True),
    R("rawsql.real.multiply", 'RAWSQL_REAL("%1 * 1.5", [N])', [n * 1.5 for n in N], "real", **KW),
    R("rawsql.bool.compare", 'RAWSQL_BOOL("%1 > 10", [N])', [n > 10 for n in N], "boolean", **KW),
    R("rawsql.date.constant", 'RAWSQL_DATE("DATE \'2004-04-15\'")', dt.date(2004, 4, 15), "date", **KW),
    R("rawsql.date.from_field", 'RAWSQL_DATE("%1 + INTERVAL 1 DAY", [D])', [None if d is None else d + dt.timedelta(days=1) for d in [
        dt.date(2004, 4, 15), dt.date(2004, 1, 1), dt.date(2004, 12, 31), dt.date(2005, 1, 1), dt.date(2024, 2, 29), dt.date(2023, 3, 15),
        dt.date(2021, 1, 3), dt.date(2020, 12, 31), None, dt.date(2024, 12, 30), dt.date(2000, 2, 29), dt.date(1999, 12, 31)]], **KW, confirm=True),
    R("rawsql.datetime.constant", 'RAWSQL_DATETIME("TIMESTAMP \'2004-04-15 14:52:40\'")', dt.datetime(2004, 4, 15, 14, 52, 40), "datetime", **KW),
    R("rawsql.in_larger_expression", 'RAWSQL_INT("%1 + 1", [N]) * 2', [(n + 1) * 2 for n in N], **KW),
    V("rawsqlagg.int.sum", 'RAWSQLAGG_INT("SUM(%1)", [N])', 236, (), "integer", **KW),
    V("rawsqlagg.int.by_dim", 'RAWSQLAGG_INT("SUM(%1)", [N])', {"A": 100, "B": 15, "C": 121}, ("Grp",), **KW),
    V("rawsqlagg.real.avg", 'RAWSQLAGG_REAL("AVG(%1)", [N])', 236 / 12, (), "real", **KW),
    V("rawsqlagg.str.max", 'RAWSQLAGG_STR("MAX(%1)", [Cat])', "y", (), "string", **KW),
    V("rawsqlagg.bool.every", 'RAWSQLAGG_BOOL("BOOL_AND(%1 >= 0)", [N])', {"A": True, "B": False, "C": True}, ("Grp",), "boolean", **KW),
    V("rawsqlagg.date.max", 'RAWSQLAGG_DATE("MAX(%1)", [D])', dt.date(2024, 12, 30), (), "date", **KW),
    V("rawsqlagg.datetime.max", 'RAWSQLAGG_DATETIME("MAX(%1)", [TS])', dt.datetime(2024, 12, 30, 6, 30, 0), (), "datetime", **KW),
    V("rawsqlagg.arithmetic_with_aggregate", 'RAWSQLAGG_INT("SUM(%1)", [N]) / COUNT([N])', 236 / 12, (), **KW),
    E("rawsql.err.missing_argument", 'RAWSQL_INT("%2 + 1", [N])'),
    E("rawsql.err.sql_must_be_literal", "RAWSQL_INT([Grp], [N])"),
    E("rawsql.err.no_sql", "RAWSQL_INT()"),
]
