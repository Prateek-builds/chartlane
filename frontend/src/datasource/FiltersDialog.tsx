// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useRef, useState } from 'react';
import type { DatasourceFilter } from './types';

type FilterOperator = DatasourceFilter['op'];

interface FilterRow {
  key: number;
  field: string;
  op: FilterOperator;
  values: string;
  min: string;
  max: string;
}

export interface FiltersDialogProps {
  fields: { name: string; type: string }[];
  filters: DatasourceFilter[];
  onSave: (filters: DatasourceFilter[]) => void;
  onClose: () => void;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : String(value);
}

function splitValues(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function toRow(filter: DatasourceFilter, key: number): FilterRow {
  const values = filter.values.map(valueText);
  const isRange = filter.op === 'range';

  return {
    key,
    field: filter.field,
    op: filter.op,
    values: isRange ? '' : values.join(', '),
    min: isRange ? values[0] ?? '' : '',
    max: isRange ? values[1] ?? '' : '',
  };
}

function toFilter(row: FilterRow): DatasourceFilter {
  return {
    field: row.field,
    op: row.op,
    values:
      row.op === 'range'
        ? [row.min.trim(), row.max.trim()]
        : splitValues(row.values),
  };
}

export function FiltersDialog({
  fields,
  filters,
  onSave,
  onClose,
}: FiltersDialogProps) {
  const [rows, setRows] = useState<FilterRow[]>(() =>
    filters.map((filter, index) => toRow(filter, index)),
  );
  const nextKey = useRef(filters.length);

  function addRow(): void {
    const key = nextKey.current;
    nextKey.current += 1;

    setRows((current) => [
      ...current,
      {
        key,
        field: fields[0]?.name ?? '',
        op: 'in',
        values: '',
        min: '',
        max: '',
      },
    ]);
  }

  function removeRow(key: number): void {
    setRows((current) => current.filter((row) => row.key !== key));
  }

  function updateRow(key: number, patch: Partial<FilterRow>): void {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  }

  function changeOperator(key: number, op: FilterOperator): void {
    setRows((current) =>
      current.map((row) => {
        if (row.key !== key) {
          return row;
        }

        if (op === 'range' && row.op !== 'range') {
          const values = splitValues(row.values);
          return {
            ...row,
            op,
            min: values[0] ?? '',
            max: values[1] ?? '',
          };
        }

        if (op !== 'range' && row.op === 'range') {
          const values = [row.min.trim(), row.max.trim()]
            .filter((value) => value.length > 0)
            .join(', ');
          return { ...row, op, values };
        }

        return { ...row, op };
      }),
    );
  }

  return (
    <div className="ds-modal-backdrop">
      <section
        className="ds-modal ds-filters-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-filters-title"
      >
        <header className="ds-modal-header">
          <h2 id="ds-filters-title">Data source filters</h2>
          <button
            type="button"
            className="ds-icon-button"
            aria-label="Close data source filters"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="ds-modal-body">
          <div className="ds-filters-toolbar">
            <p className="ds-filters-help">
              Limit the data available to every sheet that uses this data source.
            </p>
            <button
              type="button"
              className="ds-button"
              data-testid="ds-filter-add"
              onClick={addRow}
            >
              Add
            </button>
          </div>

          {rows.length === 0 ? (
            <p className="ds-filters-empty" data-testid="ds-filters-empty">
              No filters. Select Add to create one.
            </p>
          ) : (
            <div className="ds-filter-list" data-testid="ds-filter-list">
              {rows.map((row, index) => {
                const fieldIsKnown = fields.some(
                  (field) => field.name === row.field,
                );

                return (
                  <div
                    className="ds-filter-row"
                    data-testid="ds-filter-row"
                    key={row.key}
                  >
                    <select
                      className="ds-filter-field"
                      data-testid="ds-filter-field"
                      aria-label={`Field for filter ${index + 1}`}
                      value={row.field}
                      onChange={(event) =>
                        updateRow(row.key, { field: event.target.value })
                      }
                    >
                      {row.field === '' ? (
                        <option value="">Select a field</option>
                      ) : null}
                      {!fieldIsKnown && row.field !== '' ? (
                        <option value={row.field}>{row.field}</option>
                      ) : null}
                      {fields.map((field) => (
                        <option value={field.name} key={field.name}>
                          {field.name}
                        </option>
                      ))}
                    </select>

                    <select
                      className="ds-filter-operator"
                      data-testid="ds-filter-operator"
                      aria-label={`Operator for filter ${index + 1}`}
                      value={row.op}
                      onChange={(event) =>
                        changeOperator(
                          row.key,
                          event.target.value as FilterOperator,
                        )
                      }
                    >
                      <option value="in">In</option>
                      <option value="not_in">Not in</option>
                      <option value="range">Range</option>
                      <option value="contains">Contains</option>
                    </select>

                    {row.op === 'range' ? (
                      <div className="ds-filter-range">
                        <input
                          type="text"
                          className="ds-filter-min"
                          data-testid="ds-filter-min"
                          aria-label={`Minimum value for filter ${index + 1}`}
                          placeholder="Min"
                          value={row.min}
                          onChange={(event) =>
                            updateRow(row.key, { min: event.target.value })
                          }
                        />
                        <span className="ds-filter-range-separator">to</span>
                        <input
                          type="text"
                          className="ds-filter-max"
                          data-testid="ds-filter-max"
                          aria-label={`Maximum value for filter ${index + 1}`}
                          placeholder="Max"
                          value={row.max}
                          onChange={(event) =>
                            updateRow(row.key, { max: event.target.value })
                          }
                        />
                      </div>
                    ) : (
                      <input
                        type="text"
                        className="ds-filter-values"
                        data-testid="ds-filter-values"
                        aria-label={`Values for filter ${index + 1}`}
                        placeholder="Value 1, value 2"
                        value={row.values}
                        onChange={(event) =>
                          updateRow(row.key, { values: event.target.value })
                        }
                      />
                    )}

                    <button
                      type="button"
                      className="ds-button ds-filter-remove"
                      data-testid="ds-filter-remove"
                      aria-label={`Remove filter ${index + 1}`}
                      onClick={() => removeRow(row.key)}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className="ds-modal-footer">
          <button
            type="button"
            className="ds-button"
            data-testid="ds-filters-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ds-button ds-button-primary"
            data-testid="ds-filters-ok"
            onClick={() => onSave(rows.map(toFilter))}
          >
            OK
          </button>
        </footer>
      </section>
    </div>
  );
}

export default FiltersDialog;
