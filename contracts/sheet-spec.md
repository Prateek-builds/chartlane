# Sheet Spec v0.1

The one structure everything writes and the compiler reads (editor, future .twb import, AI).
Names and behaviour follow Tableau's concepts so Tableau users feel at home.

## Workbook
```json
{
  "chartlane": "0.1",
  "name": "Sales overview",
  "datasources": [{"id": "ds_retail", "name": "Retail"}],
  "calcs": [{"datasource": "ds_retail", "name": "Profit Ratio", "formula": "SUM([Profit]) / SUM([Sales])"}],
  "parameters": [{"name": "Top N", "type": "integer", "value": 10,
                  "allowed": {"kind": "range", "min": 1, "max": 50, "step": 1}}],
  "sheets": {"Sheet 1": { "...": "SheetSpec" }},
  "dashboards": {"Dashboard 1": { "...": "DashboardSpec" }},
  "order": ["Sheet 1", "Dashboard 1"]
}
```
- Calculated fields belong to a data source (as in Tableau) and are referenced by name like any field.
- Parameters belong to the workbook. `type`: string | integer | real | date | boolean.
  `allowed.kind`: all | list (`list: [{"value": .., "alias": ..}]`) | range (`min`, `max`, `step`).
  In formulas a parameter is `[Parameters].[Top N]` or `[Top N]`.

## SheetSpec
```json
{
  "datasource": "ds_retail",
  "columns": [Pill],
  "rows": [Pill],
  "marks": {
    "type": "automatic",          // automatic|bar|line|area|circle|square|shape|text|pie|gantt|map
    "color": Pill|null, "size": Pill|null, "shape": Pill|null, "angle": Pill|null,
    "label": [Pill], "detail": [Pill], "tooltip": [Pill],
    "colorPalette": null           // optional named palette or {"type":"diverging","low":..,"high":..}
  },
  "measureValues": [Pill],        // contents of the Measure Values card when :Measure Values is used
  "filters": [Filter],
  "sort": [{"field": "Category", "by": "field|manual|alpha", "pill": Pill|null, "direction": "asc|desc", "order": []}],
  "totals": {"grandRow": false, "grandColumn": false, "subtotals": false},
  "dualAxis": false,               // true: the last two measures on rows (or columns) share one axis area
  "format": {"Sales": {"number": "currency", "decimals": 0}},
  "title": "Sheet 1"
}
```

### Pill (a field on a shelf)
```json
{
  "field": "Sales",               // source field, calc name, or ":Measure Names" / ":Measure Values"
  "agg": "SUM",                   // SUM|AVG|MIN|MAX|COUNT|COUNTD|MEDIAN|ATTR|NONE (dimensions: NONE)
  "discrete": false,              // Tableau's blue (true) / green (false) pill
  "date": {"part": "month", "mode": "part"},   // only for dates; mode "part" (MONTH) or "trunc" (exact month)
  "tableCalc": null,              // TableCalc, applied after aggregation
  "alias": null
}
```
A pill whose field is a calc that already aggregates (e.g. `SUM([Profit])/SUM([Sales])`) has `agg: "NONE"`.

### TableCalc (quick table calcs, as in Tableau)
```json
{"type": "running_total|difference|percent_difference|percent_of_total|rank|percentile|moving_average|index",
 "agg": "SUM",                                   // running/moving aggregation
 "computeUsing": "table_across|table_down|table_across_then_down|pane_down|pane_across|cell|fields",
 "fields": ["Order Date"],                       // when computeUsing = fields (addressing); the rest partition
 "relativeTo": "previous|first|last",            // difference types
 "window": {"prev": 2, "next": 0},               // moving_average
 "rankType": "competition|dense|unique", "direction": "desc"}
```
Table calc functions written in formulas (RUNNING_SUM, WINDOW_AVG, LOOKUP, RANK, INDEX, TOTAL, ...) use the
same `computeUsing` on the pill that holds the calc.

### Filter
```json
{"field": Pill, "kind": "categorical|range|relative_date|top|condition",
 "context": false,
 "values": ["East", "West"], "exclude": false,          // categorical
 "min": 0, "max": 1000,                                 // range (numbers or ISO dates)
 "relative": {"unit": "day|week|month|quarter|year", "last": 7, "anchor": "today", "includeCurrent": true},
 "top": {"n": 10, "nParam": "Top N", "by": Pill, "direction": "top|bottom"},
 "condition": "SUM([Sales]) > 1000",
 "show": true}                                          // show a filter card on the sheet/dashboard
```
Filter order is Tableau's: extract → data source → context → FIXED LOD → dimension → INCLUDE/EXCLUDE → measure
→ table calc filters.

## DashboardSpec
```json
{"size": {"mode": "fixed|automatic", "w": 1200, "h": 800},
 "zones": [{"id": "z1", "type": "sheet|filter|parameter|legend|text|image|blank|container",
            "sheet": "Sheet 1", "field": "Region", "text": "", "direction": "horizontal|vertical",
            "children": ["z2"], "x": 0, "y": 0, "w": 600, "h": 400, "floating": false}],
 "actions": [{"type": "filter|highlight|url", "source": ["Sheet 1"], "targets": ["Sheet 2"],
              "on": "select|hover|menu", "fields": ["Region"], "clear": "show_all|keep|exclude", "url": ""}]}
```

## Query result (compiler → frontend)
See `api.md`, `POST /api/query`.


---

# v0.2 additions

All keys optional; v0.1 files stay valid. Groups, sets and bins are FIELDS listed on the data source (not calcs), so the editor can show their dialogs and the importer reports them green. Trend lines and forecast are later (not used in the source site).

## Workbook level
```json
"datasources": [{"id","name",
  "startOfWeek": "sunday",                       // Tableau start-of-week; DATETRUNC/DATEDIFF/WEEK honour it   [dates ~49,500 uses]
  "fiscalYearStart": 1,                          // month 1-12
  "filters": [Filter],                           // data source filters: applied before context, shared by all sheets
  "fields": {"Region": {                         // per-field metadata (Tableau: column attributes)
      "aliases": {"E": "East"},                  // value aliases (display only; filters/calcs use raw values) [190/190]
      "hidden": false, "caption": "Region",
      "role": "dimension", "type": "string", "defaultAgg": "SUM",
      "format": FormatSpec, "comment": ""}},
  "hierarchies": [{"name": "Geography", "levels": ["Country","State","City"]}],      // [87 workbooks]
  "groups": [{"name": "Region (group)", "field": "Region", "members": {"Coast": ["East","West"]}, "includeOther": true}],
  "sets":   [{"name": "Top Customers", "field": "Customer", "members": ["Ann"], "exclude": false}],
  "bins":   [{"name": "Sales (bin)", "field": "Sales", "size": 100, "sizeParam": null}]
}]
```
Compiler rule: groups/sets/bins are fields. A group is a CASE over the base field, a set is a boolean (in/out) field, a bin is FLOOR((x-peg)/size)*size. They are listed here (not as calcs) so the editor can show the group/set/bin dialogs and the importer reports green. M13 currently writes them as calcs (amber); if the planner prefers that, say so and delete this block, but then M11 must still offer "edit group" on a calc with `origin`.

## SheetSpec additions
```json
"marks": { ...,
  "colorPalette": string | {"type":"diverging|sequential|stepped","low","mid","high","steps":5,"reverse":false,"center":0,"min":null,"max":null},
  "sizeValue": 0.5,            // slider 0..1 when no size pill
  "opacity": 1.0, "border": {"color": "#fff"}, "stack": "auto|on|off",
  "label": [Pill], "labelOptions": {"show": true, "which": "all|minmax|selected|highlighted", "font": FontSpec, "align": "...", "direction": "...", "matchColor": false},
  "line": {"type":"linear|step|jump","width":2,"markers":false},
  "tooltip": [Pill], "tooltipText": "<Region>: <SUM(Sales)>", "tooltipSheet": "Sheet 3"   // viz in tooltip [55 workbooks]
},
"axes": {"rows|columns|<measure>": {"range":"auto|fixed","min":null,"max":null,"reversed":false,"scale":"linear|log",
         "title":"","showHeader":true,"zeroLine":true,"gridLines":true,"tickMarks":"auto|none|fixed","synchronize":false}},
"marksCards": {"<measure name>": {"type":"bar", "color":..., ...}},    // one card per axis of a dual-axis sheet; "All" = marks
"referenceLines": [{"id","axis":"rows|columns","kind":"line|band|distribution","scope":"table|pane|cell",
                    "formula":"AVERAGE|MEDIAN|CONSTANT|...","field":Pill|null,"constant":null,"label":"value|computation|custom","format":FormatSpec}],
"trendLines": [{"model":"linear|log|exp|poly|power","field":Pill}],          // [later]
"forecast": {"periods": 3},                                                     // [later]
"pages": Pill|null,
"fit": "standard|width|height|entire",
"filters": [Filter + {"wildcard": {"match":"contains|starts_with|ends_with|exactly","value":""},
                      "onlyRelevant": false, "applyTo": "all|selected|this", "applyToSheets": [], "includeNull": true,
                      "relative": {"unit","last","next","toDate":false,"anchor"}}],   // kinds add: "wildcard"
"sort": [... existing ...],
"totals": {"grandRow","grandColumn","subtotals","position":"after|before","aggregation":"auto|sum|avg|min|max","subtotalFields":[]},
"format": {"<field or :Measure Names>": FormatSpec},
"formatPanes": {"worksheet": {"font","shading","border"}, "rows": {...}, "columns": {...}, "grid": {"lines":true,"banding":true,"zeroLines":true}},
"showEmpty": {"rows": false, "columns": false, "missingValues": "gaps|zero"}
```
`Pill.agg` adds `STDEV|STDEVP|VAR|VARP|PERCENTILE:<p>|COLLECT`; `Pill.date.part` adds `dayofyear|isoweek|isoyear|isoquarter|monthyear|...`; `Pill.tableCalc` adds `restartEvery: "Field"|null`, `atLevel: "Field"|"deepest"`, `sortBy`, and types `yoy_growth|compound_growth|ytd_total`.
`FormatSpec` = `{"tableau": "c\"$\"#,##0.0;(c\"$\"#,##0.0)" (raw Tableau format string, takes precedence), "number":"number|currency|percent|scientific|date|text","decimals":0,"units":"none|K|M|B","prefix":"","suffix":"","negative":"minus|parens","null":"Null","date":"mmm yyyy"}`. `FontSpec` = family/size/color/bold/italic.

## DashboardSpec additions
```json
"size": {"mode": "fixed|range|automatic", "w","h","minW","minH","maxW","maxH"},
"zones": [{ ..., "type": "... | web | button | download | extension",
            "url": "", "target": {"sheet|dashboard|url"}, "toggles": "zoneId",     // show/hide button [~45 workbooks]
            "visible": true, "padding": {"outer":4,"inner":4}, "border": {...}, "background": "#fff",
            "fit": "...", "showTitle": true, "showCaption": false}],
"deviceLayouts": [{"device": "phone|tablet", "zones": [Zone], "size": {...}}],   // [144 workbooks]
"actions": [{"type": "filter|highlight|url|goto_sheet|set|parameter", "name": "", "source": [...], "targets": [...],
             "on": "select|hover|menu", "fields": [...], "clear": "show_all|keep|exclude", "url": "",
             "targetMode": "tab|popup", "param": "...", "set": "..."}]
```

## Result (`/api/query`) additions
`columns[].alias` map for display, `referenceLines` computed values, `axes` resolved ranges when synchronised.


## v0.2.1 engine results (22 Nov, from M5b; code: backend/chartlane/compiler/ref_lines.py, axes.py)
- `referenceLines[]` input adds: `from` / `to` (band ends, each `{formula, constant?}`; default MIN and MAX), `percentiles` (distribution, default [25,50,75]), `labelText` (when `label` is `custom`). Parameter constants are allowed.
- Query result adds: `referenceLines[]` (computed per scope table/pane/cell: `value`, or `from`/`to`, or one value per percentile, plus the resolved label), `axes{}` (resolved ranges; synchronised dual axes share one), `totals.position` and `totals.aggregation` echoed.
- Engine entry point: `chartlane.data.run.run_sheet(workbook, sheet, datasource, viewer=None, parameter_values=None, selection=None, pools=None, extract_store=None)`.

## v0.2.2 (23 Nov): column format hints
Query result `columns[].format` (optional FormatSpec) is the engine's default for quick table calcs: percent of total, percent difference, YoY and compound growth → `{"number":"percent","decimals":1}`; rank, index and size → `{"number":"number","decimals":0}`; running total, YTD total and moving average copy `sheet.format[field]` when set. Omitted when the user set a format for the field (`sheet.format`). The UI uses it over the measure's own format.

## v0.3 (23 Nov): pages, trend lines, forecast (agreed M11 + M5)
Sheet inputs: `pages`: Pill|null; `pagesUi` (UI only, never sent): {speed, history:{show, mode:'marks'|'trails', fade, length}}; `trendLines[]`: {id, model:'linear'|'log'|'exp'|'poly'|'power', field:Pill, degree?, confidence:bool, perColor:bool, forceZero?:bool}; `forecast`: {periods, model:'auto'|'additive'|'multiplicative'|'none', confidence:90|95|99, ignoreLast, perColor}.
Result: `pages`: {field, values:[ordered members]} and one column with `shelf:'pages'` on every row (client filters and animates, no re-query); `trendLines[]`: {id, model, degree, color:<member>|null, points:[{x,y,lower?,upper?}], equation, r2, pValue, sse, observations, coefficients[], fit:{rmse?}}; `forecast[]` (one per colour when perColor): {model, quality:'good'|'ok'|'poor', periods, color:<member>|null, rows:[{x, value, lower, upper}], measures:[...]}. x values use the view's x column type (dates as ISO strings).

## v0.4 (23 Nov): joins, unions, relationships, blending
Data source physical and logical model (Tableau 2020.2+ semantics):
- `datasources[].model`: {`tables`: [{id, name, connection?, table | custom_sql}], `logical`: [{id, physical: {root: tableId, joins: [{left, right, type: 'inner'|'left'|'right'|'full', on: [{left: field, op: '='|'<'|'>'|'<='|'>='|'!=', right: field}]}], unions: [{id, tables: [tableId...] | wildcard: {pattern, folder?}, addSourceColumn: true}]}}], `relationships`: [{from: logicalId, to: logicalId, on: [{left, op, right}], cardinality?: {from: 'one'|'many', to: 'one'|'many'}, integrity?: {from: 'all'|'some', to: 'all'|'some'}}]}.
- Physical joins and unions make one logical table (rows multiply like SQL). Relationships stay logical: the engine joins only the logical tables a sheet uses, at the sheet's level of detail, so measures are not duplicated (Tableau's relationship semantics). Cross-connection joins/relationships run through DuckDB federation (extracts or attached sources).
- Data blending (per sheet): `sheet.blend` = {primary: datasourceId, secondaries: [{datasource, links: [{primaryField, secondaryField, active: true}]}]}; secondary fields are aggregated to the link level then left-joined to the primary result (ATTR shows `*` when several values); link fields default to same-named dimensions.
Result: unchanged shape; `columns[].source` names the logical table for the data pane.

## v0.4.1 (23 Nov): Show Missing Values
`sheet.showMissing`: list of pill display labels (equal to the engine column names, e.g. `MONTH(Order Date)`) whose exact-date or bin members are filled from first to last with NULL measures (pill menu "Show Missing Values"). Date parts in `part` mode are not filled yet.
