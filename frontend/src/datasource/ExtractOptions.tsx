// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import FiltersDialog from './FiltersDialog';
import type { ExtractOptions as ExtractOptionsData } from './types2';

export interface ExtractOptionsProps {
  options: ExtractOptionsData;
  onChange(options: ExtractOptionsData): void;
  columns: { name: string; type: string }[];
  visibleDimensions?: string[];
  visibleMeasures?: string[];
  usedFields?: string[];
}

type AggregateSettings = NonNullable<ExtractOptionsData['aggregate']>;
type MeasureMap = NonNullable<AggregateSettings['measures']>;

const DEFAULT_ROW_LIMIT = 1000;

function parseRowLimit(value: string): number | null {
  if (!value.trim()) {
    return null;
  }

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

function initialRowLimitText(options: ExtractOptionsData): string {
  const limit = options.rowLimit;
  if (
    typeof limit === 'number' &&
    parseRowLimit(String(limit)) !== null
  ) {
    return String(limit);
  }
  return String(DEFAULT_ROW_LIMIT);
}

export function ExtractOptions({
  options,
  onChange,
  columns,
  visibleDimensions,
  visibleMeasures,
  usedFields,
}: ExtractOptionsProps) {
  const id = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rowLimitText, setRowLimitText] = useState(() =>
    initialRowLimitText(options),
  );

  const filters = options.filters ?? [];
  const rowLimit = options.rowLimit;
  const isTopN = rowLimit !== null && rowLimit !== undefined;

  useEffect(() => {
    if (
      typeof rowLimit === 'number' &&
      parseRowLimit(String(rowLimit)) !== null
    ) {
      setRowLimitText(String(rowLimit));
    }
  }, [rowLimit]);

  function changeAggregate(enabled: boolean): void {
    const existing = options.aggregate;
    const existingMeasures: MeasureMap = existing?.measures ?? {};
    const dimensions = visibleDimensions ?? existing?.dimensions ?? [];
    const measureNames = visibleMeasures ?? Object.keys(existingMeasures);
    const measures: MeasureMap = {};

    for (const name of measureNames) {
      measures[name] = existingMeasures[name] ?? 'SUM';
    }

    const aggregate: AggregateSettings = {
      ...existing,
      enabled,
      dimensions,
      measures,
    };
    onChange({ ...options, aggregate });
  }

  function selectAllRows(): void {
    onChange({ ...options, rowLimit: null });
  }

  function selectTopN(): void {
    const limit = parseRowLimit(rowLimitText) ?? DEFAULT_ROW_LIMIT;
    setRowLimitText(String(limit));
    onChange({ ...options, rowLimit: limit });
  }

  function changeRowLimitText(value: string): void {
    setRowLimitText(value);
    const limit = parseRowLimit(value);
    if (limit !== null) {
      onChange({ ...options, rowLimit: limit });
    }
  }

  function changeHideUnused(hideUnused: boolean): void {
    onChange({
      ...options,
      hideUnused,
      usedFields: usedFields ?? options.usedFields ?? [],
    });
  }

  return (
    <>
      <section
        className="ds-extract-options"
        aria-label="Extract options"
        data-testid="extract-options"
      >
        <h3 className="ds-extract-options__title">Extract options</h3>

        <div className="ds-extract-options__filters">
          <button
            type="button"
            className="ds-extract-options__filter-button"
            onClick={() => setFiltersOpen(true)}
            data-testid="extract-options-filters"
          >
            Filters (
            <span data-testid="extract-options-filter-count">
              {filters.length}
            </span>
            )
          </button>
        </div>

        <label
          className="ds-extract-options__checkbox"
          htmlFor={`${id}-aggregate`}
        >
          <input
            id={`${id}-aggregate`}
            type="checkbox"
            checked={options.aggregate?.enabled ?? false}
            onChange={(event) => changeAggregate(event.target.checked)}
            data-testid="extract-options-aggregate"
          />
          Aggregate data for visible dimensions
        </label>

        <fieldset className="ds-extract-options__rows">
          <legend className="ds-extract-options__legend">
            Number of rows
          </legend>
          <label className="ds-extract-options__radio">
            <input
              type="radio"
              name={`${id}-row-mode`}
              checked={!isTopN}
              onChange={selectAllRows}
              data-testid="extract-options-rows-all"
            />
            All rows
          </label>
          <div className="ds-extract-options__top-n">
            <label className="ds-extract-options__radio">
              <input
                type="radio"
                name={`${id}-row-mode`}
                checked={isTopN}
                onChange={selectTopN}
                data-testid="extract-options-rows-top"
              />
              Top N
            </label>
            <input
              type="number"
              className="ds-extract-options__row-limit"
              aria-label="Top N rows"
              min={1}
              step={1}
              inputMode="numeric"
              disabled={!isTopN}
              value={rowLimitText}
              aria-invalid={isTopN && parseRowLimit(rowLimitText) === null}
              onChange={(event) => changeRowLimitText(event.target.value)}
              data-testid="extract-options-row-limit"
            />
          </div>
        </fieldset>

        <label
          className="ds-extract-options__checkbox"
          htmlFor={`${id}-hide-unused`}
        >
          <input
            id={`${id}-hide-unused`}
            type="checkbox"
            checked={options.hideUnused ?? false}
            onChange={(event) => changeHideUnused(event.target.checked)}
            data-testid="extract-options-hide-unused"
          />
          Hide all unused fields
        </label>
      </section>

      {filtersOpen && (
        <FiltersDialog
          fields={columns}
          filters={filters}
          onSave={(nextFilters) => {
            onChange({ ...options, filters: nextFilters });
            setFiltersOpen(false);
          }}
          onClose={() => setFiltersOpen(false)}
        />
      )}
    </>
  );
}

export default ExtractOptions;
