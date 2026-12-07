// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Suspense, lazy, useEffect, useState } from 'react';
import { CredentialsPrompt } from './CredentialsPrompt';
import { datasourceKeyFromError, isCredentialsRequired } from './credentials';
import { saveCredentials } from './api2';
import { runExtract } from './api';
import { createDatasourceFromQuery, getDatasourceRelation } from '../api';
import { runExtractWithOptions } from './api2';
import ExtractSettings from './ExtractSettings';
import { DataSourceFilterDialog } from './DataSourceFilterDialog';
import type { Datasource, Filter } from '../types';
import type { WorkbookDatasource } from './types';
import { AliasesDialog, CustomSplitDialog } from './GridFieldDialogs';
import { detectSeparator, maxParts, splitCalcs } from './splitField';
import { DataGrid } from './DataGrid';
import './DataSourcePage.css';

const CalcEditor = lazy(() => import('../calc/CalcEditor').then((module) => ({ default: module.CalcEditor })));

export interface CurrentDataSourcePageProps {
  id: string;
  name: string;
  /** The workbook (its data source entries): published and connector sources are previewed through it, as the viewer. */
  workbook?: unknown;
  workbookId?: number;
  /** Saves a change (mode, extract settings, last refresh, filters) onto the workbook's data source entry. */
  onChange?(patch: Partial<Datasource>): void;
  /** Create Calculated Field / Split add a calculation to the workbook. */
  onAddCalc?(calc: { datasource: string; name: string; formula: string }): void;
  /** Pivot makes a new data source from this one: the workbook adds it and the page shows it. */
  onAddSource?(source: Datasource): void;
  onDone(ds: { id: string; name: string }): void;
}

interface Preview {
  columns: { name: string; type: string; calc?: boolean }[];
  rows: unknown[][];
  truncated: boolean;
}

function humanExtractError(message: string): string {
  if (/kind is required|exactly one of table or custom_sql/i.test(message)) {
    return 'This data source has no connection to extract from. It is already stored on the server.';
  }
  return message;
}

/**
 * The Data Source tab of a connected workbook: Tableau opens the data source page of the CURRENT connection
 * (connection name, the table on the canvas, a preview grid). The Connect chooser belongs to New Data Source.
 */
export default function CurrentDataSourcePage({ id, name, workbook, workbookId, onChange, onAddCalc, onAddSource, onDone }: CurrentDataSourcePageProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [needsCredentials, setNeedsCredentials] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const entry = (workbook as { datasources?: Datasource[] } | undefined)?.datasources?.find((d) => d.id === id);
  const filters: Filter[] = entry?.filters ?? [];
  // a registered / built-in source (no connection of its own) is itself an extract: there is nothing to convert
  const builtIn = !!entry && !entry.published && (!entry.kind || entry.kind === 'extract');
  const mode = entry?.mode ?? (builtIn ? 'extract' : 'live');
  const extractable = !!entry && !entry.published && !builtIn;
  const [extractOpen, setExtractOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Preview grid interactions: sort, header / type menus, aliases, hidden fields, metadata view, row limit.
  const [sort, setSort] = useState<{ column: number; dir: 'asc' | 'desc' } | null>(null);
  const [headerMenu, setHeaderMenu] = useState<{ column: string; x: number; y: number } | null>(null);
  const [typeMenu, setTypeMenu] = useState<{ column: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ column: string; value: string } | null>(null);
  const [described, setDescribed] = useState<string | null>(null);
  const [fieldDialog, setFieldDialog] = useState<{ kind: 'aliases' | 'calc' | 'split'; column: string } | null>(null);
  const [showAliases, setShowAliases] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [metadataView, setMetadataView] = useState(false);
  // Ctrl/Cmd/Shift-click selects several columns (for Pivot); a plain click sorts
  const [selectedCols, setSelectedCols] = useState<string[]>([]);
  const [rowLimit, setRowLimit] = useState(100);
  const fieldMeta = entry?.fields ?? {};
  const patchField = (column: string, patch: Partial<NonNullable<Datasource['fields']>[string]>) =>
    onChange?.({ fields: { ...fieldMeta, [column]: { ...(fieldMeta[column] ?? {}), ...patch } } });
  const [lastRun, setLastRun] = useState<{ status: string; rows: number; seconds: number; error?: string | null } | undefined>();

  async function refresh(settings: { mode: 'full' | 'incremental'; key: string }) {
    if (!entry) return;
    setRefreshing(true);
    try {
      const run = entry.extractOptions
        ? await runExtractWithOptions(entry as unknown as WorkbookDatasource, settings.mode, settings.key, entry.extractOptions)
        : await runExtract(entry as unknown as WorkbookDatasource, settings.mode, settings.key);
      setLastRun(run);
      if (run.status === 'success') {
        onChange?.({ mode: 'extract', extract: settings, lastRefresh: (run as { finished?: string }).finished || new Date().toISOString() });
      } else {
        setError(humanExtractError(run.error || 'The extract did not complete'));
      }
    } catch (e) {
      setError(humanExtractError((e as Error).message));
    } finally {
      setRefreshing(false);
    }
  }

  function chooseMode(next: 'live' | 'extract') {
    if (next === mode) return;
    if (next === 'live') {
      onChange?.({ mode: 'live' });
      return;
    }
    if (builtIn) {
      // already stored as an extract: switching only records the choice, there is no connection to run
      onChange?.({ mode: 'extract' });
      return;
    }
    void refresh(entry?.extract ?? { mode: 'full', key: '' });
  }

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setError(undefined);
    const request = workbook
      ? fetch('/api/datasource-preview', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-ChartLane-Client': 'web' },
          body: JSON.stringify({ workbook, datasource: id, limit: rowLimit, workbookId, filters }),
        })
      : fetch('/api/datasources/' + encodeURIComponent(id) + '/preview?limit=' + rowLimit, {
          credentials: 'include',
          headers: { 'X-ChartLane-Client': 'web' },
        });
    request
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          const detail = typeof body.detail === 'string' ? body.detail : 'No preview is available for this data source';
          throw Object.assign(new Error(detail), { status: response.status });
        }
        return body as Preview;
      })
      .then((value) => !cancelled && setPreview(value))
      .catch((e: Error) => {
        if (cancelled) return;
        if (isCredentialsRequired(e)) setNeedsCredentials(datasourceKeyFromError(e));
        setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, workbook, workbookId, attempt, rowLimit]);

  const TYPE_TEXT: Record<string, string> = { string: 'varchar', integer: 'integer', real: 'double', date: 'date', datetime: 'timestamp', boolean: 'boolean' };
  // One spelling for a type everywhere (header tooltip, metadata grid): the engine says INTEGER / DOUBLE / VARCHAR…
  const friendlyType = (raw: string): string => {
    const t = raw.trim().toLowerCase().replace(/\([^)]*\)/g, '').trim();
    if (/^(u?int\w*|tinyint|smallint|bigint|hugeint|serial|bigserial)$/.test(t)) return 'Number (whole)';
    if (/^(float\w*|double.*|real|dec\w*|numeric|number|money|smallmoney)$/.test(t)) return 'Number (decimal)';
    if (t.startsWith('timestamp') || t === 'datetime') return 'Date & Time';
    if (t === 'date') return 'Date';
    if (t === 'bool' || t === 'boolean') return 'Boolean';
    return 'String';
  };
  const typeOf = (column: { name: string; type: string }) => {
    const override = fieldMeta[column.name]?.type;
    return override ? TYPE_TEXT[override] ?? column.type : column.type;
  };
  const keep = (preview?.columns ?? []).map((column, index) => ({ column, index })).filter(({ column }) => showHidden || !fieldMeta[column.name]?.hidden);
  const gridColumns = keep.map(({ column }) => ({ name: column.name, type: typeOf(column), ...(column.calc ? { calc: true } : {}) }));
  let gridRows = (preview?.rows ?? []).map((row) => keep.map(({ column, index }) => {
    const value = row[index];
    const alias = showAliases && value != null ? fieldMeta[column.name]?.aliases?.[String(value)] : undefined;
    return alias ?? value;
  }));
  if (sort && gridColumns[sort.column]) {
    const c = sort.column;
    const dir = sort.dir === 'asc' ? 1 : -1;
    gridRows = [...gridRows].sort((a, b) => {
      const x = a[c];
      const y = b[c];
      if (x == null) return y == null ? 0 : 1;
      if (y == null) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
    });
  }
  const hiddenNames = new Set(Object.entries(fieldMeta).filter(([, m]) => m.hidden).map(([n]) => n));
  const nameOf = (n: string) => fieldMeta[n]?.caption || n;
  const TYPE_CHOICES: Array<[string, NonNullable<Datasource['fields']>[string]['type']]> = [
    ['Number (decimal)', 'real'], ['Number (whole)', 'integer'], ['Date & Time', 'datetime'], ['Date', 'date'], ['String', 'string'],
  ];
  const columnValues = (column: string): unknown[] => {
    const index = (preview?.columns ?? []).findIndex((c) => c.name === column);
    return index < 0 ? [] : (preview?.rows ?? []).map((row) => row[index]);
  };
  // The grid's column menu: add an entry here (Aliases…, Create Calculated Field…, Split…) and it appears.
  // Pivot turns the selected columns into rows (Pivot Field Names / Pivot Field Values) as a new data source made from this
  // one's stored table; a source with a connection of its own pivots in the Relationships model editor.
  const pivotable = !!entry && !entry.published && builtIn;
  async function pivotColumns(picked: string[]) {
    if (!entry || picked.length < 2) return;
    try {
      const relation = await getDatasourceRelation(entry.source || entry.id);
      const quote = (n: string) => '"' + n.replace(/"/g, '""') + '"';
      const others = (preview?.columns ?? []).map((c) => c.name).filter((n) => !picked.includes(n));
      const parts = picked.map(
        (n) => 'SELECT ' + [...others.map(quote), "'" + n.replace(/'/g, "''") + '\' AS "Pivot Field Names"', quote(n) + ' AS "Pivot Field Values"'].join(', ') + ' FROM ' + relation,
      );
      const made = await createDatasourceFromQuery(entry.source || entry.id, parts.join(' UNION ALL '), name + ' (Pivot)');
      setSelectedCols([]);
      onAddSource?.(made);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const headerActions: Array<{ id: string; label: (column: string) => string; run: (column: string) => void }> = [
    { id: 'rename', label: () => 'Rename…', run: (column) => setRenaming({ column, value: nameOf(column) }) },
    {
      id: 'copy',
      label: () => 'Copy Values',
      run: (column) => {
        const index = (preview?.columns ?? []).findIndex((c) => c.name === column);
        void navigator.clipboard?.writeText((preview?.rows ?? []).map((r) => String(r[index] ?? '')).join('\n'));
      },
    },
    { id: 'hide', label: (column) => (fieldMeta[column]?.hidden ? 'Unhide' : 'Hide'), run: (column) => patchField(column, { hidden: !fieldMeta[column]?.hidden }) },
    { id: 'aliases', label: () => 'Aliases…', run: (column) => setFieldDialog({ kind: 'aliases', column }) },
    { id: 'calc', label: () => 'Create Calculated Field…', run: (column) => setFieldDialog({ kind: 'calc', column }) },
    {
      id: 'split',
      label: () => 'Split',
      run: (column) => {
        const values = columnValues(column);
        const separator = detectSeparator(values);
        // an automatic split needs a separator found in the values; otherwise ask (Custom Split)
        if (separator === null) {
          setFieldDialog({ kind: 'split', column });
          return;
        }
        for (const calc of splitCalcs(column, separator, 'all', 0, Math.max(2, maxParts(values, separator)))) {
          onAddCalc?.({ datasource: id, ...calc });
        }
      },
    },
    { id: 'customsplit', label: () => 'Custom Split…', run: (column) => setFieldDialog({ kind: 'split', column }) },
    {
      id: 'describe',
      label: () => 'Describe…',
      run: (column) => {
        const col = (preview?.columns ?? []).find((c) => c.name === column);
        setDescribed(column + '\nType: ' + (col ? friendlyType(typeOf(col)) : ''));
      },
    },
  ];
  const menuStyle = (x: number, y: number) => ({ position: 'fixed' as const, left: x, top: y, zIndex: 1000, minWidth: 170, padding: 4, background: '#fff', border: '1px solid #c8c8c8', boxShadow: '0 4px 16px rgba(0,0,0,.18)' });
  const menuItem = { display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left' as const, cursor: 'pointer', font: 'inherit' };

  return (
    <div className="ds-page" data-testid="ds-current-page">
      <header className="ds-topbar">
        <span className="ds-brand">ChartLane</span>
        <div className="ds-name-field">
          <label htmlFor="ds-current-name">Data source name</label>
          <strong id="ds-current-name" className="ds-name-text" data-testid="ds-name">{name}</strong>
        </div>
        <span className="ds-mode-toggle" role="radiogroup" aria-label="Connection">
          <label data-testid="ds-mode-live">
            <input type="radio" name="ds-connection-mode" disabled={!extractable && !builtIn} checked={mode === 'live'} onChange={() => chooseMode('live')} /> Live
          </label>
          <label data-testid="ds-mode-extract" title={builtIn ? 'This data source is already an extract' : extractable ? undefined : 'A published data source is extracted on the server'}>
            <input
              type="radio"
              name="ds-connection-mode"
              checked={mode === 'extract'}
              disabled={(!extractable && !builtIn) || refreshing}
              onChange={() => chooseMode('extract')}
            />{' '}
            Extract
          </label>
        </span>
        {builtIn ? (
          <span className="ds-extract-line" data-testid="ds-extract-line">
            Already an extract{entry?.lastRefresh ? ' · last refresh: ' + new Date(entry.lastRefresh).toLocaleString() : ''}{' '}
            <button type="button" className="ds-button" data-testid="ds-extract-edit" onClick={() => setExtractOpen(true)}>
              Edit…
            </button>
          </span>
        ) : mode === 'extract' ? (
          <span className="ds-extract-line" data-testid="ds-extract-line">
            {refreshing ? 'Refreshing…' : entry?.lastRefresh ? 'Last refresh: ' + new Date(entry.lastRefresh).toLocaleString() : 'Not refreshed yet'}{' '}
            <button type="button" className="ds-button" data-testid="ds-extract-edit" onClick={() => setExtractOpen(true)}>
              Edit…
            </button>
            <button type="button" className="ds-button" data-testid="ds-extract-refresh" disabled={refreshing} onClick={() => void refresh(entry?.extract ?? { mode: 'full', key: '' })}>
              Refresh
            </button>
          </span>
        ) : null}
        <span className="ds-filters-line">
          Data source filters: {filters.length}{' '}
          <button type="button" className="ds-button" data-testid="ds-filters-button" onClick={() => setFiltersOpen(true)}>
            Add…
          </button>
        </span>
        <button type="button" className="ds-button ds-button-primary ds-go-worksheet" data-testid="ds-go-worksheet" onClick={() => onDone({ id, name })}>
          Go to Worksheet
        </button>
      </header>
      {error ? (
        <div className="ds-error-banner" data-testid="ds-error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {needsCredentials !== null ? (
        <CredentialsPrompt
          datasourceName={name}
          onSubmit={async (user, password) => {
            await saveCredentials(needsCredentials, user, password);
            setNeedsCredentials(null);
            setAttempt((n) => n + 1);
          }}
          onCancel={() => setNeedsCredentials(null)}
        />
      ) : null}
      {extractOpen && entry ? (
        <ExtractSettings
          columns={preview ? preview.columns : []}
          settings={entry.extract ?? { mode: 'full', key: '' }}
          lastRun={lastRun}
          datasourceId={id}
          onChange={(settings) => onChange?.({ extract: settings })}
          options={entry.extractOptions ?? {}}
          onOptionsChange={(extractOptions) => onChange?.({ extractOptions })}
          visibleDimensions={preview ? preview.columns.filter((c) => !/^(?:u?int|integer|bigint|double|float|real|decimal|numeric|number)/i.test(c.type)).map((c) => c.name) : undefined}
          visibleMeasures={preview ? preview.columns.filter((c) => /^(?:u?int|integer|bigint|double|float|real|decimal|numeric|number)/i.test(c.type)).map((c) => c.name) : undefined}
          onUpdateNow={(settings) => refresh(settings)}
          onClose={() => setExtractOpen(false)}
        />
      ) : null}
      {filtersOpen ? (
        <DataSourceFilterDialog
          fields={preview ? preview.columns : []}
          rows={preview ? preview.rows : []}
          filters={filters}
          datasource={id}
          onSave={(next) => {
            onChange?.({ filters: next });
            setFiltersOpen(false);
          }}
          onClose={() => setFiltersOpen(false)}
        />
      ) : null}
      {headerMenu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setHeaderMenu(null)} />
          <div role="menu" data-testid="dg-header-menu" style={menuStyle(headerMenu.x, headerMenu.y)}>
            {headerActions.map((action) => (
              <button key={action.id} type="button" role="menuitem" style={menuItem} data-testid={`dg-${action.id}`}
                onClick={() => { const column = headerMenu.column; setHeaderMenu(null); action.run(column); }}>
                {action.label(headerMenu.column)}
              </button>
            ))}
            {pivotable && (
              <button
                type="button"
                role="menuitem"
                style={menuItem}
                data-testid="dg-pivot"
                disabled={(selectedCols.includes(headerMenu.column) ? selectedCols : [headerMenu.column]).length < 2}
                title={selectedCols.length < 2 ? 'Select two or more columns first (Ctrl/Cmd-click)' : undefined}
                onClick={() => { const picked = selectedCols.includes(headerMenu.column) ? selectedCols : [headerMenu.column]; setHeaderMenu(null); void pivotColumns(picked); }}
              >
                Pivot
              </button>
            )}
          </div>
        </>
      )}
      {typeMenu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setTypeMenu(null)} />
          <div role="menu" data-testid="dg-type-menu" style={menuStyle(typeMenu.x, typeMenu.y)}>
            {TYPE_CHOICES.map(([label, type]) => (
              <button key={label} type="button" role="menuitem" style={menuItem} data-testid={`dg-type-${type}`}
                onClick={() => { const c = typeMenu.column; setTypeMenu(null); patchField(c, { type }); }}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {renaming && (
        <input
          autoFocus
          aria-label="Rename field"
          data-testid="dg-rename-input"
          style={{ position: 'fixed', left: 260, top: 200, zIndex: 1000, width: 220 }}
          value={renaming.value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
          onBlur={() => setRenaming(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setRenaming(null);
            if (e.key !== 'Enter') return;
            const next = renaming.value.trim();
            const col = renaming.column;
            setRenaming(null);
            if (next) patchField(col, { caption: next });
          }}
        />
      )}
      {fieldDialog?.kind === 'aliases' ? (
        <AliasesDialog
          column={fieldDialog.column}
          values={Array.from(new Set((preview?.rows ?? []).map((row) => row[(preview?.columns ?? []).findIndex((c) => c.name === fieldDialog.column)]).filter((v) => v !== null && v !== undefined).map(String))).sort()}
          aliases={fieldMeta[fieldDialog.column]?.aliases ?? {}}
          onSave={(aliases) => {
            patchField(fieldDialog.column, { aliases });
            setFieldDialog(null);
          }}
          onClose={() => setFieldDialog(null)}
        />
      ) : null}
      {fieldDialog?.kind === 'calc' ? (
        <Suspense fallback={null}>
          <CalcEditor
            open
            datasource={id}
            initial={{ datasource: id, name: `${fieldDialog.column} (calculation)`, formula: `[${fieldDialog.column}]` }}
            onClose={() => setFieldDialog(null)}
          />
        </Suspense>
      ) : null}
      {fieldDialog?.kind === 'split' ? (
        <CustomSplitDialog
          column={fieldDialog.column}
          detected={detectSeparator(columnValues(fieldDialog.column))}
          parts={(separator) => Math.max(2, maxParts(columnValues(fieldDialog.column), separator))}
          onOk={({ separator, off, count }) => {
            for (const calc of splitCalcs(fieldDialog.column, separator, off, count, Math.max(2, maxParts(columnValues(fieldDialog.column), separator)))) {
              onAddCalc?.({ datasource: id, ...calc });
            }
            setFieldDialog(null);
          }}
          onClose={() => setFieldDialog(null)}
        />
      ) : null}
      {described && (
        <div role="dialog" aria-label="Describe field" style={{ ...menuStyle(260, 200), whiteSpace: 'pre' }} onClick={() => setDescribed(null)}>{described}</div>
      )}
      <div className="ds-body">
        <aside className="ds-tables-pane">
          <h2 className="ds-table-list-title">Connections</h2>
          <div className="ds-table-list-row" data-testid="ds-connection-row">
            <span className="ds-table-list-name">{name}</span>
          </div>
          <h2 className="ds-table-list-title">Tables</h2>
          <ul className="ds-table-list-rows" data-testid="ds-tables-list">
            <li className="ds-table-list-row" data-testid="ds-table-row" draggable>
              <span className="ds-table-list-name">{name}</span>
              <span className="ds-table-list-count">{preview ? preview.columns.length + ' fields' : ''}</span>
            </li>
          </ul>
        </aside>
        <div className="ds-canvas" data-testid="ds-canvas">
          <div className="ds-current-card" data-testid="ds-table-card">
            <strong>{name}</strong>
            <span>{preview ? preview.columns.length + ' fields' : 'loading'}</span>
          </div>
        </div>
        <div className="ds-grid" data-testid="ds-grid">
          <div className="ds-grid-toolbar" style={{ display: 'flex', gap: 14, alignItems: 'center', justifyContent: 'flex-end', padding: '4px 8px', fontSize: 12 }}>
            <label><input type="checkbox" data-testid="dg-show-aliases" checked={showAliases} onChange={(e) => setShowAliases(e.target.checked)} /> Show aliases</label>
            <label><input type="checkbox" data-testid="dg-show-hidden" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden fields</label>
            <span role="group" aria-label="Grid view">
              <button type="button" className="ds-button" data-testid="dg-view-grid" aria-pressed={!metadataView} onClick={() => setMetadataView(false)}>Grid</button>
              <button type="button" className="ds-button" data-testid="dg-view-metadata" aria-pressed={metadataView} onClick={() => setMetadataView(true)}>Metadata</button>
            </span>
            <label>Rows: <input type="number" min={1} max={1000} data-testid="dg-rows" style={{ width: 64 }} value={rowLimit} onChange={(e) => setRowLimit(Math.max(1, Math.min(1000, Math.round(Number(e.target.value) || 100))))} /></label>
          </div>
          {metadataView ? (
            <table className="ds-data-grid-table" data-testid="dg-metadata" aria-label="Metadata">
              <thead><tr><th>Field Name</th><th>Type</th><th>Physical Table</th><th>Remote Field Name</th></tr></thead>
              <tbody>
                {keep.map(({ column }) => (
                  <tr key={column.name}>
                    <td>{column.calc ? '= ' : ''}{nameOf(column.name)}</td>
                    <td>{friendlyType(typeOf(column))}</td>
                    <td>{column.calc ? '' : name}</td>
                    <td>{column.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <DataGrid
              columns={gridColumns}
              rows={gridRows}
              truncated={preview ? preview.truncated : false}
              loading={!preview && !error}
              sort={sort}
              hiddenColumns={hiddenNames}
              displayName={nameOf}
              selectedColumns={new Set(selectedCols)}
              onHeaderClick={(column, event) => {
                const picked = gridColumns[column]?.name;
                if (picked && event && (event.ctrlKey || event.metaKey || event.shiftKey)) {
                  setSelectedCols((current) => (current.includes(picked) ? current.filter((n) => n !== picked) : [...current, picked]));
                  return;
                }
                setSelectedCols([]);
                setSort((current) => (current?.column !== column ? { column, dir: 'asc' } : current.dir === 'asc' ? { column, dir: 'desc' } : null));
              }}
              onHeaderMenu={(column, x, y) => setHeaderMenu({ column: gridColumns[column]!.name, x, y })}
              onTypeClick={(column, x, y) => setTypeMenu({ column: gridColumns[column]!.name, x, y })}
            />
          )}
        </div>
      </div>
    </div>
  );
}
