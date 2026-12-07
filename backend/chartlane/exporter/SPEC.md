# ChartLane -> Tableau export (M18 final-8): the inverse of `chartlane.importer`

Input = a ChartLane workbook dict exactly as `chartlane.importer.convert.import_bytes` produces it (contracts/sheet-spec.md v0.2 + importer/FORMAT.md).
Output = a `.twb` document (UTF-8 XML, Tableau 2023.1 shape: `<workbook version='18.1' source-build=... xmlns:user=...>` with `<datasources>`, `<worksheets>`,
`<dashboards>`, `<actions>`, `<windows>`), or a `.twbx` zip (`<name>.twb` first, assets and extract files next to it).
**Acceptance is the round trip** (`backend/tests/exporter/test_roundtrip.py`): import -> export -> import gives the same ChartLane workbook. So every module here
is the inverse of the importer module that parses the same XML: read that importer module and write the XML it would parse back to the same values.
Nothing that cannot be exported is dropped silently: `ctx.note(kind, name, status, code, message)` records an entry (code `not_exported` for unsupported
stubs, e.g. a red map mark, trend line, set action).

## Modules (each <= 400 lines, Python 3.9, lxml `etree`)
- `names.py`: `class ExportContext(workbook)`: deterministic Tableau names: `ds_internal[ds_id]` = `federated.<hex>` (hex = 10 chars of sha1 of the id), `calc_internal[(ds_id, caption)]` =
  `Calculation_<1001+n>` (calcs in workbook order), `param_internal[caption]` = `Parameter <n>` (from 1); `physical[ds_id]` = set of physical field names (keys of `ds['fields']`);
  `report` list and `note(...)`. Helper `internal_formula(ds_id, formula)` = formula with calc captions replaced by `[Calculation_N]` and `[Parameters].[Caption]` by `[Parameters].[Parameter N]`
  (use `chartlane.importer.formula.rename_refs`, mapping caption -> internal, the inverse of what the importer does).
- `datasources.py`: `parameters_datasource(ctx) -> Element|None` (the `Parameters` datasource, inverse of importer/parameters.py) and `datasource_element(ctx, ds) -> Element` (inverse of importer/connections.py +
  fields.py: federated named connection or direct connection, relation table / custom SQL text / join, `one-time-sql`, published (sqlproxy + repository-location), extract element with refresh, metadata-records,
  columns with caption/role/type/aliases/default-format/hidden/semantic-role, calculated columns, groups/bins/sets/hierarchies).
- `pills.py`: `pill_instance(ctx, ds_id, pill) -> (instance_name, [column-instance elements])` and `shelf_text(ctx, ds_id, pills) -> str` (inverse of importer/pills.py + shelves.py: derivation prefixes, `:Measure Names`,
  table calcs as `<table-calc>` children).
- `filters.py`: `filter_element(ctx, ds_id, flt) -> Element|None` (inverse of importer/filters.py).
- `sheets.py`: `worksheet_element(ctx, name, sheet) -> Element` (inverse of importer/worksheet.py: view with datasources + datasource-dependencies, filters, sorts, totals, style text formats, reference lines, panes with
  mark class and encodings, marksCards panes, rows/cols).
- `dashboards.py`: `dashboard_element(ctx, name, dash) -> Element` and `actions_element(ctx, dashboards) -> Optional[Element]` (inverse of importer/dashboard.py: size, zone tree with type-v2, floating rule, device layouts, actions).
- `twb.py`: `export_twb(workbook) -> (bytes, report)`; `export_twbx(workbook, name=None, extra_files=None) -> (bytes, report)` (zip; the Parquet extract is converted back to Hyper with tableauhyperapi when available (`chartlane.importer.hyper.available()`), else the report gets amber `hyper_unavailable` and the twbx has no extract).
  The `<windows>` section: one worksheet window per sheet with filter cards (`<card type='filter' param='[ds].[instance]'/>` for filters with show true) and parameter cards (`type='parameter'`), one dashboard window per dashboard.
