# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The synthetic reference table `ref_facts`: the same 12 rows go into DuckDB (parity tests) and into the
CSV that the Tableau reference workbook reads (tools/reference_workbook). All values are synthetic.

Columns: ID (int, dimension) K (string key 'k01'..'k12', used as the view's row dimension) Grp, Cat (strings,
Cat has one NULL) N (integer, ties/zero/negative) X (real with NULLs) S (string edge cases) D (date, with
NULL) TS (datetime, with NULL) B (boolean with NULL).
"""
import datetime as dt

COLUMNS = ["ID", "K", "Grp", "Cat", "N", "X", "S", "D", "TS", "B"]
TYPES = {"ID": "integer", "K": "string", "Grp": "string", "Cat": "string", "N": "integer", "X": "real",
         "S": "string", "D": "date", "TS": "datetime", "B": "boolean"}
DUCK_TYPES = {"integer": "INTEGER", "string": "VARCHAR", "real": "DOUBLE", "date": "DATE",
              "datetime": "TIMESTAMP", "boolean": "BOOLEAN"}
D, T = dt.date, dt.datetime

ROWS = [
    # ID K      Grp  Cat   N    X      S                D                 TS                         B
    (1, "k01", "A", "x", 10, 1.5, "Hello World", D(2004, 4, 15), T(2004, 4, 15, 14, 52, 40), True),
    (2, "k02", "A", "y", 20, 2.5, "  padded  ", D(2004, 1, 1), T(2004, 1, 1, 0, 0, 0), False),
    (3, "k03", "A", "x", 30, None, "", D(2004, 12, 31), T(2004, 12, 31, 23, 59, 59), None),
    (4, "k04", "A", "y", 40, 4.0, None, D(2005, 1, 1), T(2005, 1, 1, 0, 0, 1), True),
    (5, "k05", "B", "x", 5, -1.5, "ABC abc", D(2024, 2, 29), T(2024, 2, 29, 12, 30, 45), False),
    (6, "k06", "B", "y", 15, 2.5, "o'brien", D(2023, 3, 15), T(2023, 3, 15, 9, 5, 7), True),
    (7, "k07", "B", "x", 0, 2.5, "Café", D(2021, 1, 3), None, None),
    (8, "k08", "B", "y", -5, None, "a-b-c-d", D(2020, 12, 31), T(2020, 12, 31, 23, 0, 0), False),
    (9, "k09", "C", "x", 7, 10.0, "2004-04-15", None, T(2024, 12, 30, 6, 30, 0), True),
    (10, "k10", "C", "y", 7, 20.0, "Mississippi", D(2024, 12, 30), None, False),
    (11, "k11", "C", "x", 7, 30.0, "x", D(2000, 2, 29), T(2000, 2, 29, 18, 45, 30), None),
    (12, "k12", "C", None, 100, None, "The quick fox", D(1999, 12, 31), T(1999, 12, 31, 12, 0, 0), True),
]


def create(con, name="ref_facts"):
    """Create and fill the table in a DuckDB connection."""
    cols = ", ".join('"%s" %s' % (c, DUCK_TYPES[TYPES[c]]) for c in COLUMNS)
    con.execute('CREATE TABLE "%s"(%s)' % (name, cols))
    con.executemany('INSERT INTO "%s" VALUES (%s)' % (name, ",".join("?" * len(COLUMNS))), ROWS)


def csv_text():
    """The reference table as CSV (ISO dates, empty = NULL, true/false), for the Tableau workbook."""
    def cell(v):
        if v is None:
            return ""
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, dt.datetime):
            return v.strftime("%Y-%m-%d %H:%M:%S")
        if isinstance(v, dt.date):
            return v.isoformat()
        s = str(v)
        return '"%s"' % s.replace('"', '""') if any(ch in s for ch in ',"\n') or s != s.strip() else s
    return "\n".join([",".join(COLUMNS)] + [",".join(cell(v) for v in r) for r in ROWS]) + "\n"
