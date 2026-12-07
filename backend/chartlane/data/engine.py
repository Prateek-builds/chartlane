# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Data source access used by the compiler. Everything gets an Engine via chartlane.data.store.get_engine(ds_id)."""
from typing import Any, List, Tuple


class Engine:
    dialect = "duckdb"      # duckdb|postgres|mysql|trino|sqlite
    relation = ""           # FROM-able SQL fragment, e.g. '"sales"'

    def execute(self, sql: str) -> Tuple[List[str], List[list]]:
        """Run SQL, return (column names, rows as lists of python values)."""
        raise NotImplementedError

    def fields(self) -> List[dict]:
        """[{"name","type","role","geo"}] via chartlane.data.infer.infer_fields."""
        from chartlane.data.infer import infer_fields
        return infer_fields(self.columns())

    def columns(self) -> List[Tuple[str, str]]:
        """[(name, duckdb-style type string)] of the relation."""
        raise NotImplementedError


class DuckDBEngine(Engine):
    dialect = "duckdb"

    def __init__(self, con, relation: str):
        self.con = con
        self.relation = relation

    def execute(self, sql: str):
        cur = self.con.execute(sql)
        cols = [d[0] for d in cur.description]
        return cols, [list(r) for r in cur.fetchall()]

    def columns(self):
        cols, rows = self.execute("DESCRIBE SELECT * FROM %s" % self.relation)
        return [(r[0], str(r[1])) for r in rows]
