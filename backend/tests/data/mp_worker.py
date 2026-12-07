# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Worker process for test_multiprocess.py: one role per process, prints one JSON line with its tally.

    python mp_worker.py <role> <seconds> [args...]
roles: read-store DS_ID | refresh-store DS_ID | upload-store | read-extract ROOT DS_ID | write-extract ROOT DS_ID |
       read-duckdb-file PATH | read-sheet ROOT DS_ID
Environment: CHARTLANE_HOME, CHARTLANE_DEMO_ROWS.
"""
import json
import sys
import time
import traceback


def _loop(seconds, step):
    ok, errors = 0, []
    end = time.time() + float(seconds)
    while time.time() < end:
        try:
            step(ok)
            ok += 1
        except Exception:                                   # every failure is a finding
            errors.append(traceback.format_exc(limit=3)[-400:])
            if len(errors) >= 5:
                break
    return {"ok": ok, "errors": errors}


def _count(engine):
    _, rows = engine.execute("SELECT COUNT(*) FROM %s" % engine.relation)
    return int(rows[0][0])


def main(argv):
    role, seconds, args = argv[1], argv[2], argv[3:]
    if role == "read-store":
        from chartlane.data import store
        return _loop(seconds, lambda i: _count(store.get_engine(args[0])))
    if role == "refresh-store":
        from chartlane.data import store
        return _loop(seconds, lambda i: store.refresh(args[0]))
    if role == "upload-store":
        from chartlane.data import store
        return _loop(seconds, lambda i: store.add_upload("up%d.csv" % i, b"a,b\n1,2\n3,4\n", name="up%d" % i))
    if role in ("read-extract", "write-extract", "read-sheet"):
        from chartlane.extracts.store import ExtractStore
        store = ExtractStore(args[0])
        ds_id = args[1]
        if role == "read-extract":
            from chartlane.extracts.select import open_extract_engine
            return _loop(seconds, lambda i: _count(open_extract_engine(store, ds_id)))
        if role == "read-sheet":
            from chartlane.data.run import run_sheet
            wb = {"parameters": [], "datasources": [], "sheets": []}
            sheet = {"name": "s", "datasource": ds_id, "marks": {"type": "text"}, "columns": [], "rows": [],
                     "pills": [{"id": "p1", "shelf": "text", "field": "v", "agg": "sum", "kind": "measure"}]}
            return _loop(seconds, lambda i: run_sheet(wb, sheet, {"id": ds_id, "kind": "extract"}, extract_store=store))
        from chartlane.connectors.base import QueryResult
        from chartlane.extracts.refresh import refresh_extract

        class Source:
            dialect = "duckdb"

            def __init__(self):
                self.n = 0

            def execute(self, sql, timeout=None):
                self.n += 1
                rows = [[k, k * 2] for k in range(100 + self.n % 3)]
                return QueryResult(columns=["k", "v"], types=["integer", "integer"], rows=rows)

        source = Source()

        def step(i):
            record = refresh_extract(store, ds_id, source, "SELECT 1", mode="full")
            if record.status != "success":
                raise RuntimeError(record.error)
        return _loop(seconds, step)
    if role == "read-duckdb-file":
        from chartlane.connectors.base import ConnectionSpec
        from chartlane.connectors.registry import create_connector

        def step(i):
            connector = create_connector(ConnectionSpec(kind="duckdb", database=args[0]), None)
            try:
                connector.execute("SELECT COUNT(*) FROM t")
            finally:
                connector.close()
        return _loop(seconds, step)
    raise SystemExit("unknown role " + role)


if __name__ == "__main__":
    print(json.dumps(main(sys.argv)))
