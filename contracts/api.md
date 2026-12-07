# ChartLane HTTP API v0.1 (backend on port 8751, JSON)

| Method | Path | Owner | Body → Response |
|---|---|---|---|
| GET | /api/health | M2 | → `{"ok": true}` |
| GET | /api/datasources | M2 | → `[{"id","name","kind":"extract|live","rows"}]` |
| POST | /api/datasources/upload | M2 | multipart `file` (csv, xlsx, parquet, json) → datasource |
| POST | /api/datasources/connect | M2 | `{"kind":"postgres|mysql|trino|duckdb","url":..,"table" or "sql":..,"mode":"live|extract"}` → datasource |
| POST | /api/datasources/{id}/refresh | M2 | → datasource (re-extract) |
| GET | /api/datasources/{id}/fields | M2 | → `[{"name","type":"string|integer|real|date|datetime|boolean","role":"dimension|measure","geo":null}]` |
| POST | /api/query | M1 | `{"workbook": Workbook-subset {datasources,calcs,parameters}, "sheet": SheetSpec, "parameterValues": {..}, "selection": {..}}` → QueryResult |
| POST | /api/calc/validate | M1 | `{"datasource","formula","calcs":[..],"parameters":[..]}` → `{"ok","type","role","isAggregate","error":{"message","pos"}}` |
| GET | /api/functions | M1 | → `[{"name","category","syntax","description"}]` (for the calc editor) |
| GET/PUT | /api/workbooks/{name} | M2 | Workbook JSON, stored as files under `~/.chartlane/workbooks/` |
| GET | /api/workbooks | M2 | → list |

## QueryResult
```json
{"columns": [{"key": "c0", "name": "SUM(Sales)", "field": "Sales", "shelf": "rows|columns|color|size|label|detail|tooltip|shape|measure_values|filter",
              "type": "real", "role": "measure", "discrete": false, "agg": "SUM"}],
 "rows": [["East", 12345.6]],
 "measureNames": ["SUM(Sales)", "SUM(Profit)"],
 "totals": {"grand": [[...]], "sub": [[...]]},
 "sql": "SELECT ...", "ms": 12, "warnings": []}
```
Rows are long form (one per mark tuple); `:Measure Names`/`:Measure Values` arrive pivoted long
(one row per measure) so the frontend can lay out crosstabs. Data source access goes through one Python
interface in `backend/chartlane/data/` (`get_engine(datasource_id) -> Engine` with `.dialect` and `.execute(sql)`),
owned by M2, used by M1.
