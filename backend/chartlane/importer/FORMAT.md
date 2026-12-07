# ChartLane importer: how Tableau files map to a ChartLane workbook (M13)

> **Sheet Spec v0.2 (contracts/sheet-spec.md, 22 Nov) is the target format. Section 10 below overrides every earlier statement that differs.**

Input: `.twb`, `.twbx` (zip with a .twb, images, extracts), `.tds`, `.tdsx`. Output: one ChartLane workbook JSON
(contracts/sheet-spec.md, extended as below) plus a conversion report. **Import is a mapping, not a translation:**
calc formula text is kept as it is (only internal names are replaced by captions, see §4); custom SQL and initial
SQL are kept as they are. Nothing is dropped silently: every source element gets exactly one report entry.

Everything here is written from Tableau's public documentation and memory of the XML, tested on SYNTHETIC files only
(`demo/synthetic-tableau/`). Places where real files may differ are marked **(A#)**; they still need checking against more real files.

## 1. Public interface (all modules under `backend/chartlane/importer/`, Python 3.9)

| Module | Function | Meaning |
|---|---|---|
| `report.py` | `class Report(file, kind)` | `.add(kind, name, status, code=None, message="")` (amber/red need a code, else ValueError; several entries may share kind+name), `.ensure(kind, name)` (adds a green entry when none exists), `.entries` (list of dicts), `.inventory` (dict kind -> count of source elements), `.to_dict()`; `render_markdown(rep: dict) -> str`, `render_html(rep: dict) -> str` |
| `package.py` | `load_package(data: bytes, filename: str) -> Package`; `class PackageError(ValueError)` | `Package(kind, name, xml: bytes, files: Dict[str, bytes])`; kind in twb/twbx/tds/tdsx; for zips `xml` is the top-level .twb/.tds, `files` all other entries (path -> bytes); zip-slip, no workbook, bad zip, empty, unknown extension -> PackageError |
| `formula.py` | `rename_refs(formula, mapping, param_mapping) -> str` | see §4 |
| `shelves.py` | `parse_shelf(expr) -> List[{"ds","instance"}]`; `decode_instance(name) -> dict or None` | §5 |
| `pills.py` | `collect_instances(ws_el) -> dict`; `make_pill(ref, ctx, instances, report, where) -> Optional[dict]` | §5 (`where` = sheet name; issues are reported as entries of kind `worksheet`) |
| `connections.py` | `parse_connection(ds_el, report, ds_caption, params) -> dict` | `{"connection","relation","initialSql","published","extract"}` (§3); `params` = {internal name: caption}; adds the problem entries of kind `datasource` named by the caption |
| `fields.py` | `parse_fields(ds_el, report, ds_id, ctx) -> dict` | `{"fields","calcs","hierarchies"}` (§4) |
| `parameters.py` | `parse_parameters(root, report) -> (List[dict], Dict[str, str])` | ChartLane parameters and {internal name: caption} |
| `filters.py` | `parse_filter(el, ctx, instances, report, where) -> Optional[dict]`; `measure_names_pills(el, ctx, instances, report, where) -> List[dict]` | §6 |
| `worksheet.py` | `parse_worksheet(el, ctx, report) -> dict` | SheetSpec (§6) |
| `dashboard.py` | `parse_dashboard(el, ctx, report) -> dict`; `parse_actions(root, ctx, report) -> List[dict]` | §7 |
| `hyper.py` | `extract_to_parquet(hyper_bytes, out_dir, base) -> dict`; `_load_api()`; `class HyperUnavailable(Exception)` | §8 |
| `convert.py` | `build_context(root, name=None) -> dict`; `import_bytes(data, filename, out_dir=None) -> dict` | `{"workbook": {...}, "report": {...}, "assets": {package path: written file}}` |
| `api.py` | `router` | `POST /api/import` (multipart `file`) -> `{"workbooks":[wb], "report": rep}`; extracts under `$CHARTLANE_HOME/extracts/imported/<name>/`; bad input -> 400 `{"detail": ...}` |
| `__main__.py` | `main(argv) -> int` | `python -m chartlane.importer <file> [--out DIR]` writes `<name>.chartlane.json`, `.report.json`, `.report.md`, `.report.html`; prints the status line and the red/amber reasons; returns 0, or 2 when the file cannot be read |

`ctx` = `build_context(root)`, a plain dict: `{"ds_ids": {ds internal name: ChartLane id}, "ds_captions": {internal: caption}, "field_names": {ds internal: {local name without brackets or calc internal name: ChartLane name}}, "params": {internal param name: caption}, "windows": {sheet: {"cards": [{"type","param"}]}}, "sheet_names": [...], "dashboards": {dashboard name: [sheet names of its sheet zones in document order]}}`.
ChartLane datasource id = `ds_` + caption lowercased with runs of non-alphanumerics -> `_`, trimmed (`Orders (SALES)` -> `ds_orders_sales`); duplicates get `_2`; a .tds without caption uses its file name. A `.tds` root element is itself the `<datasource>` (internal name = `formatted-name`).
Report sources: each parse_* function adds the entries for the elements of its own kind(s) and calls `ensure` for each of them; `convert.py` adds `datasource`, `extract`, `workbook` entries and fills `report.inventory`.

## 2. Report

Entry: `{"kind", "name", "status": "green|amber|red", "code", "message"}`. Status meaning: **green** imports as is; **amber**
imports with the stated change; **red** not supported (reason stated, element kept as an `unsupported` stub where it
has a place in the workbook). A report is `{"file", "kind", "status" (worst of all entries), "counts": {"green","amber","red"},
"entries": [...], "inventory": {kind: n}}`. `inventory` counts source elements per kind; the test asserts that for
every kind there is one entry per source element. Kinds and entry names:

| kind | name | one entry per |
|---|---|---|
| `datasource` | datasource caption | datasource (not "Parameters") |
| `connection` | `<ds caption>/<connection name>` | named connection or relation problem (only when not plain green is it required) |
| `calc` | `<ds caption>/<calc caption>` | calculated field |
| `group`, `bin`, `set` | `<ds caption>/<caption>` | group / bin / set field |
| `hierarchy` | `<ds caption>/<name>` | drill path |
| `parameter` | caption | parameter |
| `worksheet` | sheet name | worksheet |
| `filter` | `<sheet>/<field>` | filter on a sheet |
| `refline` | `<sheet>/<id>` | reference line / band / distribution |
| `dashboard` | dashboard name | dashboard |
| `zone` | `<dashboard>/<zone id>` | zone (also in device layouts: `<dashboard>/<device>/<zone id>`) |
| `device` | `<dashboard>/<device name>` | device layout |
| `action` | action name | action |
| `extract` | datasource caption | extract (Hyper) file |
| `workbook` | file name | workbook-level facts: relationships, blends, stories, unreadable parts |

Codes (stable; tests use them): `relationships_not_in_phase_one`, `blend_not_in_phase_one`, `union_not_supported`,
`cross_connection_join`, `join_as_sql` (amber), `connection_unsupported`, `published_source_reference` (amber),
`hyper_to_parquet` (amber, D16: suggest switching to live where the warehouse table exists), `hyper_unavailable` (amber, reason),
`extract_file_missing` (amber), `group_to_calc`, `bin_to_calc`, `set_to_calc` (amber), `set_not_supported` (red),
`datetime_parameter` (amber), `mark_unsupported` (red), `dual_axis_marks_collapsed` (amber), `relative_date_window` (red),
`topn_expression` (red), `table_calc_unmapped` (amber), `zone_unsupported` (red), `zone_web` (amber), `size_range` (amber),
`action_unsupported` (red), `story_not_supported` (red), `trend_line_not_supported` (red), `forecast_not_supported` (red),
`unknown_derivation` (red), `agg_passthrough` (amber), `multiple_datasources_in_sheet` (= blend, red),
`initial_sql_placeholders` (green with message listing the placeholders kept), `custom_sql_parameters` (green, lists parameter names).

## 3. Datasource (extends `datasources[]` of sheet-spec; `id`/`name` as before)

```json
{"id": "ds_orders", "name": "Orders", "internalName": "federated.0a1b2c",
 "connection": {"kind": "exasol|trino|mysql|postgres|extract|published|other", "class": "exasol", "server": "host", "port": "8563",
                "dbname": "", "schema": "SALES", "username": "", "mode": "live|extract", "warehouse": null},
 "relation": {"type": "table|custom_sql|join|union", "table": "[SALES].[ORDERS]", "sql": null, "parameters": [],
              "join": null},
 "initialSql": {"text": "...", "placeholders": ["TableauServerUser"]},
 "extract": {"hyper": "Data/Extracts/x.hyper", "parquet": "/abs/path.parquet|null", "tables": [{"name": "Extract", "rows": 3}]},
 "published": {"name": "Shared Sales", "path": "/t/site/datasources", "server": "tableau.example", "revision": "1.0"},
 "fields": [{"name": "Region", "caption": "Region", "remote": "Region", "datatype": "string", "role": "dimension",
             "type": "nominal", "hidden": false, "aliases": {"E": "East"}, "format": "c\"$\"#,##0", "geo": null}],
 "hierarchies": [{"name": "Geography", "levels": ["Country", "State"]}]}
```
- `connection.kind` from the connection `class`: exasol, trino, mysql, postgres -> same; `hyper`/extract datasource -> `extract`; `sqlproxy` -> `published`; others (sqlserver, oracle, snowflake, excel-direct, textscan, ...) -> `other` and the datasource is **red** `connection_unsupported`.
- A `federated` connection holds `named-connections`; the relation names a named connection by `connection=`. Several named connections used by one datasource -> red `cross_connection_join`.
- `relation`: `type='table'` -> `table` (kept as written); `type='text'` -> `custom_sql`, `sql` is the text exactly as written (parameter references `<[Parameters].[Parameter 1]>` get the parameter caption: `<[Parameters].[Region]>`; parameter names listed in `parameters`); `type='join'` (same connection) -> `join` `{"type":"inner|left|right|full","left":rel,"right":rel,"on":[["[A].[k]","[B].[k]"]]}`, amber `join_as_sql` (the engine builds SQL from it); `type='union'` -> red `union_not_supported`.
- `initialSql.text` comes from the connection attribute `one-time-sql` (also read: `initial-sql`) exactly as written; `placeholders` = every `[TableauServer...]` token found in it (`[TableauServerUser]`, `[TableauServerUserFull]`, ...). They are kept; ChartLane fills them per viewer (D17).
- Extract: a datasource whose connection class is `hyper` (or has an `<extract>` element) -> `connection.kind="extract"`, `mode="extract"`, `extract.hyper` = path of the .hyper file inside the package. With a package and `tableauhyperapi`, the file is converted to Parquet in `out_dir` (`extract.parquet` set, amber `hyper_to_parquet`); without the API or without the file (plain .twb) amber `hyper_unavailable` / `extract_file_missing`, never an error.
- Published data source (`sqlproxy`): `published` from `<repository-location>`; amber `published_source_reference` ("import the .tdsx or publish it to ChartLane, then link"). Its fields from its `<column>` entries still import.
- Relationships: any `<object-graph>` with relationships (or `<relationships>`) -> workbook-level red `relationships_not_in_phase_one` with the count.

## 4. Fields and calcs (`calcs[]` of the workbook, `datasources[].fields`)

- A `<column>` with `<calculation class='tableau' formula='...'>` (and not a parameter) is a calc: `{"datasource": id, "name": caption-or-name-without-brackets, "internalName": "Calculation_123", "formula": text, "datatype", "role", "type", "hidden", "format"}`. Identical keys to sheet-spec plus extras.
- **Formula text is kept character for character, except references**: `[Calculation_123]` -> `[<caption of that calc>]`; `[Parameters].[Parameter 1]` -> `[Parameters].[<caption>]`; `[ds].[Field]` qualifiers are left alone. Quoted strings, comments (`// ...`, `/* */`) are never touched. LOD braces, table-calc functions, user functions stay as they are. Calc names equal the caption; a calc without caption uses its internal name.
- A physical `<column>` keeps `name` = local name without brackets (matches the engine column), `caption` = caption.
- Groups (`<calculation class='categorical-bin' column='[F]'>` with `<bin value='"Coast"'><value>"East"</value>…`): calc `CASE [F] WHEN 'East' THEN 'Coast' … ELSE [F] END` (`origin: "group"`), amber `group_to_calc`.
- Bins (`class='bin'`, `formula='[Sales]'`, `size`, `peg`): calc `FLOOR(([Sales] - peg) / size) * size + peg` with `peg` omitted when 0 (`origin: "bin"`), amber `bin_to_calc`; `size` may be a parameter reference (renamed like above).
- Sets (`<group name='[Set 1]' user:ui-builder='filter-group'>` with member groupfilters): calc `[F] IN ('a','b')` boolean (`origin: "set"`), amber `set_to_calc`; sets defined by top/condition -> red `set_not_supported`.
- Hierarchies: `<drill-paths><drill-path name='X'><field>[A]</field>…` -> `hierarchies` (green).
- Aliases: `<aliases><alias key='"E"' value='East'/>` -> `fields[].aliases` with the key unquoted (green). Default format: column attribute `default-format` kept raw in `format` (green).
- Parameters (workbook-level `Parameters` datasource): `<column param-domain-type='any|list|range' datatype value caption>` -> `{"name": caption, "internalName": "Parameter 1", "type", "value", "allowed": {...}}` (sheet-spec); `datetime` -> `date`, amber `datetime_parameter`. Values: strip the Tableau literal syntax (`"Sales"` -> `Sales`, `#2024-01-01#` -> `2024-01-01`, `true` -> `true`).

## 5. Shelf expressions and pills (`shelves.py`, `worksheet.py`)

A shelf (`<rows>`, `<cols>`) is text like `([ds].[none:Region:nk] * [ds].[none:Cat:nk]) / [ds].[sum:Sales:qk]` or `[ds].[:Measure Names]`.
`parse_shelf` returns the refs in left-to-right order, ignoring operators and parentheses: each ref `{"ds": "ds", "instance": "none:Region:nk"}`
(measure names: `{"ds":..., "instance": ":Measure Names"}`; `[ds].[Multiple Values]` is `:Measure Values`).
A ref becomes a Pill by looking up `instance` among the sheet's `<datasource-dependencies><column-instance name='[...]' column='[Region]' derivation='None' type='nominal'>` entries **(A1)**; fallback: decode `deriv:Field:typecode`.

Derivation -> pill: `None`/`User` -> `agg NONE`; `Sum Avg Min Max Count CountD Median Attribute` -> `SUM AVG MIN MAX COUNT COUNTD MEDIAN ATTR`;
`Year Quarter Month Day Week Weekday Hour Minute Second` -> `date {part, mode: "part"}`; `Year-Trunc Quarter-Trunc Month-Trunc Week-Trunc Day-Trunc Hour-Trunc` -> `mode: "trunc"`; `Month-Year`? not used.
Other aggregations (`Stdev`, `Var`, …) -> pill agg passed through uppercased, amber `agg_passthrough`; unknown derivation -> red `unknown_derivation`.
`type` attribute: `nominal`/`ordinal` -> `discrete: true` for dimensions; the pill is discrete when the instance type code (`nk`, `ok`) says so and continuous for `qk`. Pill `field` = the ChartLane name of the column (caption of calcs).
Table calcs: a `<table-calc>` child of the column-instance: `type`: `CumTotal`->running_total, `Diff`->difference, `PctDiff`->percent_difference, `PctTotal`->percent_of_total, `Rank`->rank, `Percentile`->percentile, `MovingCalc`/`MovingAverage`->moving_average, `Index`->index; `aggregation`->`agg`; `ordering-type`: `Columns`->table_across, `Rows`->table_down, `ColumnsInPane`->pane_across, `RowsInPane`->pane_down, `CellInPane`->cell, `Field` (children `<order field='[ds].[none:X:nk]'/>`)->fields; `relative-to`->relativeTo; unmapped -> amber `table_calc_unmapped` and the original attributes kept in `tableCalc.raw` **(A2)**. A formula table calc (calc with RUNNING_SUM etc.) uses the same child for addressing.
Mark types: `Automatic Bar Line Area Circle Square Shape Text Pie GanttBar Map` -> `automatic bar line area circle square shape text pie gantt map`; `Map` is red `mark_unsupported` (maps not used); `Polygon Density Multipolygon` red.

## 6. Worksheet -> SheetSpec (sheet-spec.md plus)

`rows`/`columns` from the shelves; `marks` from the first `<pane>`'s `<mark class>` and `<encodings>` (`color size shape angle` -> one pill; `text` -> `label`, `lod` -> `detail`, `tooltip` -> `tooltip`, repeats allowed).
Several panes with different `mark class` (dual axis) -> `dualAxis: true`, marks of the first pane, amber `dual_axis_marks_collapsed` **(A3)**; the same class -> `dualAxis: true`, green.
`:Measure Names`/`Multiple Values` on shelves: `measureValues` = the measures listed in the `:Measure Names` filter (`<groupfilter function='member' member='"[ds].[sum:Sales:qk]"'>`); that filter is not emitted as a filter.
Filters (`<filter>`, with attribute `context='true'` -> `"context": true` **(A4)**):
- `class='categorical'`: groupfilter tree of `union`/`member`/`except`/`level-members` -> `categorical` with `values` (quotes removed; `#date#` -> ISO) and `exclude`; only `level-members` (All) -> `exclude: true, values: []`. `filter` groupfilter with `expression` -> `condition`. Top N (`function='end'`, `count` literal or parameter, `end='top|bottom'`, inner `function='order'` with `expression='SUM([Sales])'` and `direction`) -> `top` `{"n": 10 | "nParam": caption, "by": Pill from AGG([Field]), "direction": "top|bottom"}`; a complicated expression -> red `topn_expression`.
- `class='quantitative'`: `<min>`/`<max>` (`#...#` dates) -> `range`; `included-values='non-null'` etc. ignored with the range.
- `class='relative-date'`: `period-type`, `first-period`, `last-period`: `last = -first + 1`, `includeCurrent = (last-period == 0)`; any window that cannot be expressed that way (future periods) -> red `relative_date_window`. `anchor` kept as `relative.anchor` (default `today`).
- `show: true` when the sheet's window `<cards>` list a `type='filter'` card for the same field **(A5)**.
- Filters on a data source or extract level (`<datasource-filter>` or `class='...' extract='true'`) are kept in `filters` with `"level": "datasource"`.
Sorts (`<sort>`): `class='computed'` (`column`, `using`, `direction`) -> `{"by": "field", "pill": …}`; `alphabetic` -> `alpha`; `manual` (`<dictionary><bucket>`) -> `manual` + `order`; `natural` -> no entry.
Totals: `<totals rows= columns= subtotals=/>` child of `<table>` **(A6)**. Totals: `rows='true'` -> `grandRow`, `columns='true'` -> `grandColumn`, `subtotals` -> `subtotals`. Number formats (`c` prefix = currency, `p` = percent, `n` = number; decimals = digits after the point in the first section): `<format attr='text-format' field='[ds].[sum:Sales:qk]' value='c"$"#,##0'/>` in `<style>` -> `format[Sales] = {"tableauFormat": raw, "number": "currency|number|percent", "decimals": n}`.
Reference lines (`<reference-line axis-column scope formula value-column id>`, `<reference-band>`, `<reference-distribution>`) -> `referenceLines[]` `{"id","axis":"rows|columns" (the shelf holding the axis-column pill),"kind":"line|band|distribution","scope":"table|pane|cell" (from per-table/per-pane/per-cell),"formula","field": Pill of value-column,"constant": number or null,"label": label-type attribute}` (green). `<trend-line>` -> red `trend_line_not_supported`; `<forecast>` -> red `forecast_not_supported`.
A worksheet using more than one non-Parameters datasource (blend) -> sheet imported on its first datasource, `"unsupported": ["blend"]`, red `multiple_datasources_in_sheet`; workbook-level entry `blend_not_in_phase_one` counts them.
Report entries of a sheet: kind `worksheet` (name = sheet), one `filter` entry per `<filter>` (name `<sheet>/<ChartLane field name>`; the Measure Names filter gets a green entry with code `measure_names_filter`), one `refline` entry per reference element (name `<sheet>/<id>`). A red part (mark, filter, trend line, forecast) is listed in `sheet["unsupported"]` by its code.
Sheet `datasource` = ChartLane id of its first datasource. Sheet `title` = sheet name unless a `<layout-options><title>` text exists. Also `"hidden"` for sheets only in dashboards (window `hidden='true'`), `"parametersShown": [captions]`.

## 7. Dashboards

`<dashboard name>`: `size` from `<size sizing-mode='fixed|automatic|range' minwidth minheight maxwidth maxheight>` (`range` -> automatic, amber `size_range`). Zones are flattened to ChartLane's list with `children` ids. Tableau coordinates are 0–100000 of the dashboard: convert to pixels of a fixed size (`x*w/100000`), keep the proportions for automatic. `type-v2`: `layout-basic`/`layout-flow` -> `container` (`param='horz'|'vert'` -> `direction`); a zone with `name` and no `type-v2` -> `sheet`; `filter` -> `filter` (`field` = ChartLane field from `param`, `sheet` = `name`); `paramctrl` -> `parameter`; `color|size|shape|map` legends -> `legend`; `text`/`title` -> `text` (runs joined); `bitmap` -> `image` (`src` = `param`, asset kept); `web` -> `web` (`url`), amber `zone_web`; `empty` -> `blank`; any other -> red `zone_unsupported` with `{"type":"unsupported","raw": type-v2}`. `floating: true` when the zone is a direct child of a `layout-basic` zone that is not the tiled flow, or has `floating='true'` / `is-fixed='true'` **(A7)**.
`<devicelayouts><devicelayout name='Phone'>` -> `devices: [{"name": "phone", "size": {...}, "zones": [...]}]` (green; entries `device` and `zone`).
Actions (`<actions><action name caption>`): `tsc:tsl-filter` -> `filter`; `tsc:brush` -> `highlight`; a `<link expression=… kind='url'>` -> `url` (`url` = expression); others (set/parameter actions, `tabdoc:goto-sheet`) -> red `action_unsupported` (kept as `{"type":"unsupported", "raw": command}`). `source` = the `<source worksheet=…>` names (or all sheets of `dashboard=` when only a dashboard is given), `targets` = sheets of the `target` dashboard minus `exclude` params, `on` from `<activation type='on-select|on-hover|on-menu'>`, `clear`: `auto-clear='true'` -> `show_all`, else `keep`; `fields` from param `source-field-names` (comma list) or `[]` for `special-fields='all'`.

Details the tests pin down: dashboard has `"root"` = id of the first zone; every ChartLane zone is `{"id","type","x","y","w","h","floating"}` plus its type fields (`sheet`; `field`+`sheet` for filter/legend; `field` for parameter, a ChartLane name; `text` = the runs joined; `src` for image = the `param` path; `url` for web; `children`+`direction` for containers, `layout-basic` without `param` = `vertical`, `horz` -> `horizontal`); x/y/w/h are integer pixels of the fixed size (`round(x * w / 100000)`), for automatic size use the raw 0–100000 proportions. A device is `{"name": lowercased, "root", "size", "zones"}`, `vscroll`/`hscroll`/`automatic` sizing -> `{"mode": "automatic", "h": minheight}`. Actions carry `"name"` (= caption, else name), `"url"` always (`""` when not a URL action), `targets` = the sheets of the target dashboard in document order minus `exclude` minus the source sheets; a URL action has no targets. Entry names for zones in a device layout: `<dashboard>/<device name as written>/<zone id>`.

## 8. Hyper -> Parquet (`hyper.py`)

`extract_to_parquet(hyper_bytes, out_dir, base)` writes the bytes to a temp file, starts `HyperProcess`, lists user tables in all schemas (usually `Extract`.`Extract`), `COPY (SELECT * FROM t) TO '<out_dir>/<base>.parquet' WITH (FORMAT PARQUET)` (one file per table: `<base>.<table>.parquet` when several), returns `{"parquet": path, "tables": [{"name", "rows", "columns": [{"name","type"}]}]}`. Raises `HyperUnavailable(reason)` when `tableauhyperapi` cannot be imported or the process cannot start (the caller reports amber `hyper_unavailable`).

## 9. Assumptions checked against real files (8 public Tableau 8.x–2021 files in demo/synthetic-tableau/real, 22 Nov)
Confirmed: **A1** `<column-instance column derivation name type pivot>` plus `<column>` copies (with `<calculation>`) inside `<datasource-dependencies>` · **A9** initial SQL is the connection attribute `one-time-sql` (real files carry it even when empty) · relationships live in an `object-graph`/`<relationships>`; sets are `<group ... user:ui-builder='filter-group'>`; drill paths, parameters (`param-domain-type`), categorical groups as I wrote them.
**Wrong, now fixed:** feature-prefixed names (`_.fcp.<Feature>.true|false...<name>` on elements and attributes, e.g. `type-v2`, `relation`, `object-graph`): `normalize.py` runs right after parsing · the object model keeps a legacy single-table `relation` next to a `type='collection'` one: legacy is used (as `relation-legacy`) · **A10** actions use param `field-captions` (not `source-field-names`), the source has no `dashboard` attribute and the target may be a worksheet · **A7** tiled sheet zones sit directly under a `layout-basic` root in real files: floating only when a flow sibling exists or `floating='true'` · old `.tde` extracts (class `dataengine`) cannot go through Hyper: amber `tde_not_supported`, no crash · empty `one-time-sql` is no initial SQL · a cross-connection join is only red (no extra `join_as_sql`).
Not seen in any real file (still unverified): **A2** table-calc `ordering-type` values · **A3** dual-axis panes · **A4** context filters · **A5** filter cards with `param` in `<windows>` · **A6** totals · **A8** Measure Names filter contents · worksheet `<filter>` shapes in general (none of the 8 files has one) · reference lines · device layouts · Hyper (`.hyper`) extract connection form. These need a modern (2021+) workbook with filters, table calcs and dual axes.

## 10. Sheet Spec v0.2 mapping (overrides sections 2–7 where different)

- `datasources[].fields` is a **dict** keyed by field name: `{"caption", "role", "type" (data type: string|integer|real|date|datetime|boolean), "hidden", "remote", "aliases": {...}}` plus `"format": FormatSpec` when the column has `default-format`, `"geo"` when it has a semantic role (no `datatype`/nominal keys). Calcs: `format` is a FormatSpec too.
- **FormatSpec** (`formatspec.py: parse_format(raw) -> dict|None`): `{"tableau": raw, "number": "currency|percent|number|date", "decimals": n}`; `c` prefix = currency, `p` = percent, `n` or none with `#`/`0` = number; decimals = digits after the point of the first `;` section; a `;` section starting with `(` adds `"negative": "parens"`; date formats (contain yy/dd/mmm, no `#`/`0`; a leading `*` is dropped) -> `number: "date"` and `"date": text`; unknown text -> `{"tableau": raw}` only. Sheet `format[field]` uses the same FormatSpec (key `tableau`, not `tableauFormat`).
- Groups, bins, sets are **not calcs**: `datasources[].groups = [{"name","field","members": {"Coast": ["East","West"]},"includeOther": false}]` (Tableau group `<bin value='"Coast"'><value>..`), `bins = [{"name","field","size": 100,"sizeParam": null}]` (`sizeParam` = parameter caption when the size is a parameter, size then null; add `"peg"` only when non-zero), `sets = [{"name","field","members": [...],"exclude": false}]`. Report entries kinds group/bin/set are **green** (codes `group_to_calc`, `bin_to_calc`, `set_to_calc` no longer exist). A set that is not a plain member list stays red `set_not_supported` and is dropped from `sets` (its name is in the report).
- Folders (`<folders-common><folder name role><folder-item name type/>`): not in the spec -> one entry per folder, kind `folder`, name `<ds caption>/<folder name>`, amber `folders_not_mapped` ("display folders are not imported"). Inventory kind `folder`.
- Datasource extras (`dsextras.py: parse_datasource_extras(ds_el, ctx, report, ds_caption) -> dict`): `<date-options start-of-week='monday' fiscal-year-start='july'/>` -> `startOfWeek` (lowercase) and `fiscalYearStart` (month number; name or number accepted); `<filter>` children of the `<datasource>` -> `filters` (same Filter dicts as sheets, via filters.parse_filter; entry kind `filter`, name `<ds caption>/<field>`; inventory counts them in kind `filter`). Only present keys are returned (`{}` when nothing). These keys go on the datasource dict.
- Relative date filters: window = periods `first..last` around the current one: `includeCurrent = first <= 0 <= last`; `last` (past count, counts the current period when includeCurrent) = (number of periods in `first..min(last,-1)`) + (1 if includeCurrent else 0); `next` = number of periods in `max(first,1)..last`. Emitted `relative` is `{"unit","last","next","anchor","includeCurrent"}` (next always present). Examples: -11..0 -> last 12, next 0, current included; -12..-1 -> 12, 0, not included; 1..6 -> 0, 6, not included; 0..6 -> last 1, next 6, current included. The code `relative_date_window` no longer exists.
- Dashboard: `devices` is renamed **`deviceLayouts`**: `[{"device": "phone", "root", "size", "zones"}]`. `size` for sizing-mode `range` -> `{"mode": "range", "minW","minH","maxW","maxH"}` (no amber `size_range`); `web` zones are plain zones (no amber `zone_web`). Zone `type-v2='button'` -> `{"type": "button"}` with amber `button_target_unmapped` ("button target cannot be read yet"). Other unknown `type-v2` -> red `zone_unsupported` stub as before.
- Actions: `tabdoc:goto-sheet` -> `{"type": "goto_sheet", "targets": [sheet], "targetMode": "tab", ...}` green (the sheet name from param `sheet`); `tsc:set-parameter` -> `{"type": "parameter", "param": <parameter caption or raw name without brackets/qualifier>, "raw": command, ...}` and set actions (`tsc:set-set`/`tsc:set-...`) -> `{"type": "set", "set": <name>, "raw": command}`: both stay red `action_unsupported` but keep their data. Every action dict has `name, type, source, targets, on, fields, clear, url`.
- Sheets: `referenceLines[]`: `formula` uppercased (`average` -> `AVERAGE`), `label` = `value|computation|custom` from `label-type` (`automatic` -> `value`). `trendLines = [{"model": "linear|log|exp|poly|power", "field": Pill}]` and `forecast = {"periods": n}` are kept (class names logarithmic/exponential/polynomial map to log/exp/poly) but stay red `trend_line_not_supported` / `forecast_not_supported` (not used in the source site: later). Dual axis: `marksCards = {"<measure field name>": {"type": mark}}` from the panes that have `id` and `y-axis-name`/`x-axis-name` (only when 2 or more such panes; helper `sheetextras.py: parse_marks_cards(table, ctx, instances, report, where) -> dict`, `parse_trend_forecast(table, ctx, instances, report, where) -> (trendLines, forecast)`); `dualAxis` true; amber `dual_axis_marks_collapsed` is gone.
- Styles: any `<format>`/`<encoding>` under `<table><style>` or `<pane><style>` that the importer does not map is listed, never dropped: `styles.py: unmapped_style_attrs(table_el) -> ["cell:font-size", ...]` (`element:attr`, or `element:encoding:attr`; once each, document order; the handled attrs `text-format` and `line-visibility` are not listed). If the list is non-empty the worksheet gets one amber entry `style_unmapped` whose message lists them.
- Still to map later (reported through `style_unmapped` for now): fonts, shading, borders, axis ranges/reversed/ticks, colour palettes, tooltip text and viz-in-tooltip, titles/captions, label options, totals position, filter extras (`applyTo`, `onlyRelevant`, wildcard).
