// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { serverApi } from '../serverApi';
import type {
  ViewFilterField,
  ViewFilterValue,
} from '../types';
import '../styles/viewfilters.css';

export interface ViewFiltersProps {
  workbookId: number;
  view: string;
  value: ViewFilterValue[];
  onChange(next: ViewFilterValue[]): void;
}

interface LoadedValues {
  values: string[];
  truncated: boolean;
}

interface FilterSectionProps {
  workbookId: number;
  view: string;
  field: string;
  entry: ViewFilterValue | undefined;
  onUpdate: (
    field: string,
    selectedValues: string[],
    exclude: boolean,
    allValues: string[],
  ) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function FilterSection({
  workbookId,
  view,
  field,
  entry,
  onUpdate,
}: FilterSectionProps) {
  const reactId = useId();
  const bodyId = `${reactId}-values`;
  const requestRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<LoadedValues | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      requestRef.current += 1;
    };
  }, []);

  const loadValues = useCallback(async () => {
    if (data || loading) {
      return;
    }

    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);

    try {
      const response = await serverApi.filterValues(workbookId, view, field);
      if (requestRef.current !== requestId) {
        return;
      }
      setData({
        values: response.values.map((item) => String(item)),
        truncated: response.truncated,
      });
    } catch (loadError) {
      if (requestRef.current === requestId) {
        setError(errorMessage(loadError, 'Could not load filter values'));
      }
    } finally {
      if (requestRef.current === requestId) {
        setLoading(false);
      }
    }
  }, [data, field, loading, view, workbookId]);

  const toggleOpen = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen && !data && !loading) {
      void loadValues();
    }
  };

  const allValues = data?.values ?? [];
  const selectedValues = entry
    ? entry.values.map((item) => String(item))
    : allValues;
  const selectedSet = new Set(selectedValues);
  const exclude = entry?.exclude ?? false;

  return (
    <section
      className={`srv-view-filter${open ? ' srv-view-filter--open' : ''}`}
      data-testid={`view-filter-${field}`}
      aria-label={`${field} filter`}
    >
      <button
        type="button"
        className="srv-view-filter__toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        data-testid={`view-filter-toggle-${field}`}
        onClick={toggleOpen}
      >
        <span className="srv-view-filter__chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span>{field}</span>
      </button>

      {open && (
        <div
          id={bodyId}
          className="srv-view-filter__body"
          aria-busy={loading}
        >
          {loading && (
            <div className="srv-view-filter__status" aria-live="polite">
              Loading values…
            </div>
          )}

          {!loading && error && (
            <div className="srv-view-filter__error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="srv-view-filter__retry"
                onClick={() => void loadValues()}
              >
                Retry
              </button>
            </div>
          )}

          {!loading && !error && data && (
            <>
              <div className="srv-view-filter__toolbar">
                <div
                  className="srv-view-filter__bulk"
                  role="group"
                  aria-label="Select all / None"
                >
                  <button
                    type="button"
                    className="srv-view-filter__bulk-button"
                    onClick={() =>
                      onUpdate(field, [...allValues], exclude, allValues)
                    }
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="srv-view-filter__bulk-button"
                    onClick={() => onUpdate(field, [], exclude, allValues)}
                  >
                    None
                  </button>
                </div>
              </div>

              {allValues.length > 0 ? (
                <ul
                  className="srv-view-filter__values"
                  aria-label={`Values for ${field}`}
                >
                  {allValues.map((option, index) => (
                    <li key={`${option}-${index}`}>
                      <label className="srv-view-filter__value">
                        <input
                          type="checkbox"
                          checked={selectedSet.has(option)}
                          onChange={(event) => {
                            const nextSelected = new Set(selectedValues);
                            if (event.currentTarget.checked) {
                              nextSelected.add(option);
                            } else {
                              nextSelected.delete(option);
                            }
                            onUpdate(
                              field,
                              Array.from(nextSelected),
                              exclude,
                              allValues,
                            );
                          }}
                        />
                        <span>{option}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="srv-view-filter__status">No values</div>
              )}

              {data.truncated && (
                <div className="srv-view-filter__note" role="note">
                  Showing the first {allValues.length} values
                </div>
              )}

              <label className="srv-view-filter__exclude">
                <input
                  type="checkbox"
                  checked={exclude}
                  onChange={(event) =>
                    onUpdate(
                      field,
                      selectedValues,
                      event.currentTarget.checked,
                      allValues,
                    )
                  }
                />
                <span>Exclude</span>
              </label>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function ViewFilters({
  workbookId,
  view,
  value,
  onChange,
}: ViewFiltersProps) {
  const [fields, setFields] = useState<ViewFilterField[] | null>(null);
  const [fieldsError, setFieldsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFields(null);
    setFieldsError(null);

    serverApi
      .viewFilters(workbookId, view)
      .then((response) => {
        if (!cancelled) {
          setFields(
            response.filter((item) => item.kind === 'categorical'),
          );
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setFieldsError(errorMessage(error, 'Could not load filters'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [view, workbookId]);

  const updateFilter = useCallback(
    (
      field: string,
      selectedValues: string[],
      exclude: boolean,
      allValues: string[],
    ) => {
      const selectedSet = new Set(selectedValues);
      const allSelected =
        allValues.length === 0
          ? selectedSet.size === 0
          : allValues.every((option) => selectedSet.has(option));

      if ((selectedSet.size === 0 && !exclude) || allSelected) {
        onChange(value.filter((item) => item.field !== field));
        return;
      }

      const optionSet = new Set(allValues);
      const orderedValues = allValues.filter((option) =>
        selectedSet.has(option),
      );
      const valuesOutsideOptions = Array.from(selectedSet).filter(
        (option) => !optionSet.has(option),
      );
      const normalisedValues = Array.from(
        new Set([...orderedValues, ...valuesOutsideOptions]),
      );
      const nextEntry: ViewFilterValue = {
        field,
        values: normalisedValues,
        exclude,
      };
      const existingIndex = value.findIndex((item) => item.field === field);

      if (existingIndex === -1) {
        onChange([...value, nextEntry]);
        return;
      }

      onChange(
        value.map((item, index) =>
          index === existingIndex ? nextEntry : item,
        ),
      );
    },
    [onChange, value],
  );

  if (fieldsError) {
    return (
      <div
        className="srv-view-filters"
        data-testid="view-filters-error"
      >
        <div
          className="srv-view-filters__message srv-view-filters__message--error"
          role="alert"
        >
          {fieldsError}
        </div>
      </div>
    );
  }

  if (fields === null) {
    return (
      <div
        className="srv-view-filters"
        data-testid="view-filters-loading"
      >
        <div className="srv-view-filters__message" aria-live="polite">
          Loading filters…
        </div>
      </div>
    );
  }

  if (fields.length === 0) {
    return (
      <div
        className="srv-view-filters"
        data-testid="view-filters-empty"
      >
        <div className="srv-view-filters__message">
          This view has no filters
        </div>
      </div>
    );
  }

  return (
    <div className="srv-view-filters" data-testid="view-filters">
      <div className="srv-view-filters__header">
        <span className="srv-view-filters__title">Filters</span>
        <button
          type="button"
          className="srv-view-filters__clear"
          data-testid="view-filters-clear"
          onClick={() => onChange([])}
        >
          Clear filters
        </button>
      </div>

      <div className="srv-view-filters__sections">
        {fields.map((item) => (
          <FilterSection
            key={`${workbookId}/${view}/${item.field}`}
            workbookId={workbookId}
            view={view}
            field={item.field}
            entry={value.find((entry) => entry.field === item.field)}
            onUpdate={updateFilter}
          />
        ))}
      </div>
    </div>
  );
}

export default ViewFilters;
