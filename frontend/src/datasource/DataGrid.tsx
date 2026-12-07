// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export interface DataGridColumn {
  name: string;
  type: string;
  /** A calculated (or Split) field: drawn with the calculation marker. */
  calc?: boolean;
}

export interface DataGridProps {
  columns: DataGridColumn[];
  rows: unknown[][];
  truncated?: boolean;
  loading?: boolean;
  error?: string;
  /** Interactive preview (Data Source page of a connected workbook). All optional. */
  sort?: { column: number; dir: 'asc' | 'desc' } | null;
  onHeaderClick?: (columnIndex: number, event?: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => void;
  /** Columns drawn as selected (the Model preview's multi-select for Pivot). */
  selectedColumns?: Set<string>;
  onHeaderMenu?(columnIndex: number, x: number, y: number): void;
  onTypeClick?(columnIndex: number, x: number, y: number): void;
  /** Column names shown greyed (hidden fields) and a display name per column (rename). */
  hiddenColumns?: ReadonlySet<string>;
  displayName?(name: string): string;
}

interface TypeGlyph {
  kind: 'number' | 'string' | 'date';
  text: string;
  label: string;
}

const MAX_RENDERED_ROWS = 100;
const NUMERIC_TYPE =
  /^(?:u?int(?:eger)?\d*|tinyint|smallint|bigint|hugeint|float\d*|double(?:\s+precision)?|real|dec(?:imal)?|numeric|number|money|smallmoney|serial|bigserial)\b/;

function glyphForType(type: string): TypeGlyph {
  const normalized = type
    .trim()
    .toLocaleLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim();

  if (NUMERIC_TYPE.test(normalized)) {
    return { kind: 'number', text: '#', label: 'Number' };
  }

  if (
    normalized === 'date' ||
    normalized === 'datetime' ||
    normalized === 'time' ||
    normalized === 'timetz' ||
    normalized.startsWith('timestamp') ||
    normalized.startsWith('time ')
  ) {
    return { kind: 'date', text: '📅', label: 'Date' };
  }

  return { kind: 'string', text: 'Abc', label: 'String' };
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }

  try {
    const serialized = JSON.stringify(value);
    if (serialized !== undefined) {
      return serialized;
    }
  } catch {
    // Fall through to a readable representation for circular or non-JSON values.
  }

  try {
    return String(value);
  } catch {
    return '[Unformattable value]';
  }
}

export function DataGrid({
  columns,
  rows,
  truncated = false,
  loading = false,
  error,
  sort = null,
  onHeaderClick,
  onHeaderMenu,
  onTypeClick,
  hiddenColumns,
  selectedColumns,
  displayName,
}: DataGridProps) {
  if (error) {
    return (
      <div
        className="ds-data-grid ds-data-grid-error"
        data-testid="data-grid-error"
        role="alert"
      >
        {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div
        className="ds-data-grid ds-data-grid-loading"
        data-testid="data-grid-loading"
        role="status"
      >
        Loading preview…
      </div>
    );
  }

  const visibleRows = rows.slice(0, MAX_RENDERED_ROWS);
  const rowLimitApplied = rows.length > MAX_RENDERED_ROWS;

  return (
    <div className="ds-data-grid">
      <div className="ds-data-grid-scroll">
        <table className="ds-data-grid-table" aria-label="Data preview">
          <thead className="ds-data-grid-head">
            <tr>
              {columns.map((column, columnIndex) => {
                const base = glyphForType(column.type);
                const glyph = column.calc ? { ...base, text: '=' + base.text, label: 'Calculation' } : base;
                return (
                  <th
                    key={`${column.name}-${columnIndex}`}
                    className="ds-data-grid-header"
                    data-testid={`dg-header-${column.name}`}
                    scope="col"
                    data-selected={selectedColumns?.has(column.name) ? 'true' : undefined}
                    title={column.type}
                    aria-sort={sort?.column === columnIndex ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    style={{
                      ...(onHeaderClick ? { cursor: 'pointer' } : {}),
                      ...(hiddenColumns?.has(column.name) ? { opacity: 0.4 } : {}),
                      ...(selectedColumns?.has(column.name) ? { background: '#cfe0f3' } : {}),
                    }}
                    onClick={onHeaderClick ? (event) => onHeaderClick(columnIndex, event) : undefined}
                    onContextMenu={
                      onHeaderMenu
                        ? (event) => {
                            event.preventDefault();
                            onHeaderMenu(columnIndex, event.clientX, event.clientY);
                          }
                        : undefined
                    }
                  >
                    <span
                      className={`ds-data-grid-type ds-data-grid-type-${glyph.kind}`}
                      role="img"
                      aria-label={glyph.label}
                      data-testid={`dg-type-${column.name}`}
                      onClick={
                        onTypeClick
                          ? (event) => {
                              event.stopPropagation();
                              onTypeClick(columnIndex, event.clientX, event.clientY);
                            }
                          : undefined
                      }
                    >
                      {glyph.text}
                    </span>
                    <span className="ds-data-grid-column-name">{displayName ? displayName(column.name) : column.name}</span>
                    {sort?.column === columnIndex && (
                      <span className="ds-data-grid-sort" aria-hidden="true"> {sort.dir === 'asc' ? '▲' : '▼'}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="ds-data-grid-body">
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  className="ds-data-grid-empty"
                  colSpan={Math.max(columns.length, 1)}
                >
                  No rows to display.
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rowIndex) => (
                <tr key={rowIndex} className="ds-data-grid-row">
                  {columns.map((column, columnIndex) => {
                    const value = row[columnIndex];
                    const isNumber =
                      (typeof value === 'number' || typeof value === 'bigint') &&
                      glyphForType(column.type).kind === 'number';
                    const isNull = value === null || value === undefined;
                    const cellClass = [
                      'ds-data-grid-cell',
                      isNumber ? 'ds-data-grid-number' : '',
                      isNull ? 'ds-data-grid-null' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <td
                        key={`${column.name}-${columnIndex}`}
                        className={cellClass}
                        data-align={isNumber ? 'right' : undefined}
                      >
                        {formatCell(value)}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {rowLimitApplied && (
        <p className="ds-data-grid-note" data-testid="data-grid-row-limit">
          Showing first 100 rows
        </p>
      )}
      {truncated && (
        <p className="ds-data-grid-note" data-testid="data-grid-truncated">
          Preview truncated; additional rows are available.
        </p>
      )}
    </div>
  );
}

export default DataGrid;
