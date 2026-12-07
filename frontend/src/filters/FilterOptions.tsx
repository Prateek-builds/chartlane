// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';
import type { Filter, RelativeDateFilter } from '../types';

type ApplyTo = NonNullable<Filter['applyTo']>;
type Wildcard = NonNullable<Filter['wildcard']>;
type Mode = NonNullable<Filter['mode']>;
type ModeOption = { value: string; label: string };

const LIST_MODES: ModeOption[] = [
  { value: 'multi', label: 'Multiple Values (list)' },
  { value: 'single', label: 'Single Value (list)' },
  { value: 'dropdown_multi', label: 'Multiple Values (dropdown)' },
  { value: 'dropdown', label: 'Single Value (dropdown)' },
  { value: 'single_slider', label: 'Single Value (slider)' },
  { value: 'wildcard', label: 'Wildcard' },
];

const RANGE_MODES: ModeOption[] = [
  { value: 'slider', label: 'Slider' },
  { value: 'range', label: 'Range of values' },
];

const WILDCARD_MATCHES: Array<{
  value: Wildcard['match'];
  label: string;
}> = [
  { value: 'contains', label: 'Contains' },
  { value: 'starts_with', label: 'Starts with' },
  { value: 'ends_with', label: 'Ends with' },
  { value: 'exactly', label: 'Exactly' },
];

export function FilterOptions(props: {
  filter: Filter;
  sheetNames: string[];
  isString: boolean;
  isDate: boolean;
  onChange: (patch: Partial<Filter>) => void;
}) {
  const { filter, sheetNames, isDate, onChange } = props;
  const applyTo = filter.applyTo ?? 'this';
  const selectedSheets = filter.applyToSheets ?? [];
  const wildcard: Wildcard = filter.wildcard ?? {
    match: 'contains',
    value: '',
  };
  const relative: RelativeDateFilter = filter.relative ?? {
    unit: 'day',
    last: 1,
    anchor: '',
    includeCurrent: false,
  };
  const modeOptions: ModeOption[] =
    filter.kind === 'range'
      ? RANGE_MODES
      : filter.kind === 'categorical' || filter.kind === 'wildcard'
        ? LIST_MODES
        : [];

  const updateRelative = (patch: Partial<RelativeDateFilter>) => {
    onChange({ relative: { ...relative, ...patch } });
  };

  const updateRelativeNext = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const value = event.target.value;
    updateRelative({ next: value === '' ? undefined : Number(value) });
  };

  const toggleSheet = (name: string, checked: boolean) => {
    const applyToSheets = checked
      ? selectedSheets.includes(name)
        ? selectedSheets
        : [...selectedSheets, name]
      : selectedSheets.filter((sheet) => sheet !== name);
    onChange({ applyToSheets });
  };

  return (
    <section
      className="ao-filter-options"
      style={{ display: 'grid', gap: 8 }}
    >
      <label className="ao-filter-option">
        <input
          type="checkbox"
          data-testid="fo-include-null"
          aria-label="Include Null values"
          checked={filter.includeNull ?? true}
          onChange={(event) =>
            onChange({ includeNull: event.target.checked })
          }
        />
        Include Null values
      </label>

      <label className="ao-filter-option">
        <input
          type="checkbox"
          data-testid="fo-relevant"
          aria-label="Show only relevant values"
          checked={filter.onlyRelevant ?? false}
          onChange={(event) =>
            onChange({ onlyRelevant: event.target.checked })
          }
        />
        Show only relevant values
      </label>

      <label className="ao-filter-option">
        Apply to worksheets
        <select
          data-testid="fo-apply-to"
          aria-label="Apply to worksheets"
          value={applyTo}
          onChange={(event) =>
            onChange({ applyTo: event.target.value as ApplyTo })
          }
        >
          <option value="all">All using this data source</option>
          <option value="selected">Selected worksheets</option>
          <option value="this">Only this worksheet</option>
        </select>
      </label>

      {applyTo === 'selected' && (
        <fieldset className="ao-filter-sheets">
          <legend>Worksheets</legend>
          {sheetNames.map((name) => (
            <label className="ao-filter-sheet" key={name}>
              <input
                type="checkbox"
                data-testid={`fo-sheet-${name}`}
                aria-label={`Apply to worksheet ${name}`}
                checked={selectedSheets.includes(name)}
                onChange={(event) =>
                  toggleSheet(name, event.target.checked)
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
      )}

      {filter.kind === 'wildcard' && (
        <div className="ao-filter-wildcard">
          <label className="ao-filter-option">
            Wildcard match
            <select
              data-testid="fo-wild-match"
              aria-label="Wildcard match"
              value={wildcard.match}
              onChange={(event) =>
                onChange({
                  wildcard: {
                    ...wildcard,
                    match: event.target.value as Wildcard['match'],
                  },
                })
              }
            >
              {WILDCARD_MATCHES.map((option) => (
                <option value={option.value} key={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ao-filter-option">
            Wildcard value
            <input
              type="text"
              data-testid="fo-wild-value"
              aria-label="Wildcard value"
              value={wildcard.value}
              onChange={(event) =>
                onChange({
                  wildcard: { ...wildcard, value: event.target.value },
                })
              }
            />
          </label>
        </div>
      )}

      {modeOptions.length > 0 && (
        <label className="ao-filter-option">
          Card style
          <select
            data-testid="fo-mode"
            aria-label="Card style"
            value={filter.mode ?? modeOptions[0].value}
            onChange={(event) =>
              onChange({ mode: event.target.value as Mode })
            }
          >
            {modeOptions.map((option) => (
              <option value={option.value} key={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}
