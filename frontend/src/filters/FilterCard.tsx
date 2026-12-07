// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { datePartLabel } from '../datePartLabel';
import { TextFormatDialog, fontStyle } from '../dialogs/TextFormatDialog';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { runQuery } from '../api';
import type { RunQueryRequest } from '../api';
import { fetchFilterValues, memberStrings } from '../authoringApi';
import { useStore } from '../store';
import { emptySheet, MEASURE_NAMES, pillLabel } from '../types';
import type {
  Filter,
  ParameterValue,
  Pill,
  RelativeDateFilter,
  SheetSpec,
  Workbook,
} from '../types';
import {
  describeFilter,
  displayFieldName,
  setRange,
  setRelative,
  toggleValue,
} from './filterLogic';
import { DomainRange } from './DomainRange';
import './FilterCard.css';

export interface FilterCardProps {
  filter: Filter;
  index: number;
  onEdit?: (index: number) => void;
  /** Sheet the filter belongs to; defaults to the active tab (dashboards pass the zone's sheet). */
  sheetName?: string;
}

export interface FilterCardsProps {
  onEdit?: (index: number) => void;
}

type UpdateFilter = (next: Filter) => void;
type CardMode = NonNullable<Filter['mode']>;

interface ModeOption {
  mode: CardMode;
  label: string;
}

const CATEGORICAL_MODE_OPTIONS: ModeOption[] = [
  { mode: 'multi', label: 'Multiple values (list)' },
  { mode: 'single', label: 'Single value (list)' },
  { mode: 'dropdown_multi', label: 'Multiple values (dropdown)' },
  { mode: 'dropdown', label: 'Single value (dropdown)' },
  { mode: 'single_slider', label: 'Single value (slider)' },
  { mode: 'wildcard', label: 'Wildcard match' },
];

const RANGE_MODE_OPTIONS: ModeOption[] = [
  { mode: 'slider', label: 'Slider' },
];

const distinctCache = new Map<string, Promise<string[]>>();
const relevantCache = new Map<string, Promise<string[]>>();

export function clearFilterCardValueCache(): void {
  distinctCache.clear();
  relevantCache.clear();
}

function loadDistinctValues(request: RunQueryRequest): Promise<string[]> {
  const key = JSON.stringify(request);
  const cached = distinctCache.get(key);
  if (cached) return cached;

  const pending = runQuery(request)
    .then((result) => {
      const values = new Set<string>();
      for (const row of result.rows) {
        const value = row[0];
        if (value !== null && value !== undefined) values.add(String(value));
      }
      return [...values];
    })
    .catch((error: unknown) => {
      distinctCache.delete(key);
      throw error;
    });

  distinctCache.set(key, pending);
  return pending;
}

function relevantValuesKey(
  workbook: Workbook,
  sheet: SheetSpec,
  pill: Pill,
  otherFilters: Filter[],
): string {
  // The current filter is deliberately removed from the sheet in this key.
  // Editing its selected values must not invalidate its own domain, while any
  // change to another filter on the sheet must do so.
  return JSON.stringify({
    workbook: {
      datasources: workbook.datasources,
      calcs: workbook.calcs,
      parameters: workbook.parameters,
    },
    sheet: { ...sheet, filters: otherFilters },
    pill,
    mode: 'relevant',
    otherFilters,
  });
}

function loadRelevantValues(
  workbook: Workbook,
  sheet: SheetSpec,
  pill: Pill,
  otherFilters: Filter[],
): Promise<string[]> {
  const key = relevantValuesKey(workbook, sheet, pill, otherFilters);
  const cached = relevantCache.get(key);
  if (cached) return cached;

  const pending = fetchFilterValues(workbook, sheet, pill, 'relevant')
    .then((result) => memberStrings(result.values, result.hasNull))
    .catch((error: unknown) => {
      relevantCache.delete(key);
      throw error;
    });

  relevantCache.set(key, pending);
  return pending;
}

function clearFilterPatch(filter: Filter): Partial<Filter> {
  switch (filter.kind) {
    case 'categorical':
      return { values: [], exclude: false };
    case 'range':
      return { min: null, max: null };
    case 'relative_date': {
      const relative = filter.relative ?? {
        unit: 'day' as const,
        last: 7,
        anchor: 'today',
        includeCurrent: true,
      };
      // A zero-length relative window represents the cleared state. Retain the
      // unit and other editor preferences so clearing does not change granularity.
      return { relative: { ...relative, last: 0 } };
    }
    case 'wildcard':
      return {
        wildcard: {
          match: filter.wildcard?.match ?? 'contains',
          value: '',
        },
      };
    case 'condition':
      return { condition: null };
    case 'formula':
      return { formula: '' };
    case 'top':
      return { top: null };
    default:
      return {};
  }
}

/** Members of a date-part filter read as words (January, Q1, Monday), not 1..12. */
function memberLabel(filter: Filter, value: string): string {
  const date = filter.field.date;
  return date && date.mode === 'part' ? datePartLabel(date.part, value) : value;
}

const ROW_HEIGHT = 22;
const WINDOW_ABOVE = 200;

function Checklist({
  filter,
  domain,
  loading,
  failed,
  update,
  query = '',
}: {
  filter: Filter;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
  /** Dropdown filters: only the members containing this text are listed. */
  query?: string;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const selected = new Set(
    (filter.values ?? [])
      .filter((value) => value !== null)
      .map((value) => String(value)),
  );
  const values = [...new Set([...domain, ...selected])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const implicitAll = !filter.exclude && selected.size === 0;
  const isChecked = (value: string) =>
    implicitAll || (filter.exclude ? !selected.has(value) : selected.has(value));
  const allChecked =
    implicitAll || (values.length > 0 && values.every(isChecked));

  const toggle = (value: string) => {
    // An empty inclusion list means All. Materialize it before deselecting so
    // toggleValue can produce its compact exclusion representation.
    const base = implicitAll && values.length
      ? { ...filter, values: [...values] }
      : filter;
    update(toggleValue(base, value, values));
  };

  const needle = query.trim().toLowerCase();
  const shown = needle ? values.filter((value) => memberLabel(filter, value).toLowerCase().includes(needle)) : values;
  // Thousands of members: only the rows in view (plus a margin) are rendered, on a fixed row height.
  const windowed = shown.length > WINDOW_ABOVE;
  const first = windowed ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 20) : 0;
  const last = windowed ? Math.min(shown.length, first + 100) : shown.length;
  const rows = shown.slice(first, last);

  return (
    <div className="fc-checklist">
      <label className="fc-check fc-all">
        <input
          type="checkbox"
          data-testid="filter-card-(All)"
          checked={allChecked}
          onChange={() =>
            update({ ...filter, values: [...values], exclude: false })
          }
        />
        <span>(All)</span>
      </label>
      <div
        className="fc-checklist-rows"
        data-testid="fc-checklist-rows"
        data-windowed={windowed ? 'true' : undefined}
        style={windowed ? { maxHeight: 220, overflowY: 'auto', position: 'relative' } : undefined}
        onScroll={windowed ? (event) => setScrollTop(event.currentTarget.scrollTop) : undefined}
      >
        {windowed && <div style={{ height: first * ROW_HEIGHT }} aria-hidden="true" />}
        {rows.map((value) => (
          <label className="fc-check" key={value} title={value} style={windowed ? { height: ROW_HEIGHT, boxSizing: 'border-box' } : undefined}>
            <input
              type="checkbox"
              data-testid={`filter-card-${value}`}
              checked={isChecked(value)}
              onChange={() => toggle(value)}
            />
            <span>{memberLabel(filter, value)}</span>
          </label>
        ))}
        {windowed && <div style={{ height: (shown.length - last) * ROW_HEIGHT }} aria-hidden="true" />}
      </div>
      {needle && shown.length === 0 && <div className="fc-status">No match</div>}
      {loading && <div className="fc-status">Loading values…</div>}
      {failed && <div className="fc-status">Could not load values</div>}
      {!loading && !failed && values.length === 0 && (
        <div className="fc-status">No values</div>
      )}
    </div>
  );
}

function selectedStrings(filter: Filter): Set<string> {
  return new Set(
    (filter.values ?? [])
      .filter((value) => value !== null)
      .map((value) => String(value)),
  );
}

function mergedDomainValues(
  filter: Filter,
  domain: string[],
): { selected: Set<string>; values: string[] } {
  const selected = selectedStrings(filter);
  return {
    selected,
    values: [...new Set([...domain, ...selected])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  };
}

function DomainStatus({
  loading,
  failed,
  empty,
}: {
  loading: boolean;
  failed: boolean;
  empty: boolean;
}) {
  return (
    <>
      {loading && <div className="fc-status">Loading values…</div>}
      {failed && <div className="fc-status">Could not load values</div>}
      {!loading && !failed && empty && (
        <div className="fc-status">No values</div>
      )}
    </>
  );
}

function SingleValueList({
  filter,
  index,
  domain,
  loading,
  failed,
  update,
}: {
  filter: Filter;
  index: number;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
}) {
  const { selected, values } = mergedDomainValues(filter, domain);
  const current = selected.size === 1 ? [...selected][0] : null;
  const groupName = `filter-card-value-${index}`;

  return (
    <div className="fc-checklist fc-single-list">
      <label className="fc-check fc-all">
        <input
          type="radio"
          name={groupName}
          value=""
          data-testid="filter-card-(All)"
          checked={selected.size === 0}
          onChange={() => update({ ...filter, values: [], exclude: false })}
        />
        <span>(All)</span>
      </label>
      {values.map((value) => (
        <label className="fc-check" key={value} title={value}>
          <input
            type="radio"
            name={groupName}
            value={value}
            data-testid={`filter-card-${value}`}
            checked={current === value}
            onChange={() =>
              update({ ...filter, values: [value], exclude: false })
            }
          />
          <span>{memberLabel(filter, value)}</span>
        </label>
      ))}
      <DomainStatus
        loading={loading}
        failed={failed}
        empty={values.length === 0}
      />
    </div>
  );
}

function DropdownMultiChecklist({
  filter,
  domain,
  loading,
  failed,
  update,
}: {
  filter: Filter;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = [...selectedStrings(filter)];
  const selectionSummary = selected.map((value) => memberLabel(filter, value)).join(', ');
  const summary = selected.length === 0
    ? '(All)'
    : filter.exclude
      ? `All except ${selectionSummary}`
      : selectionSummary;

  return (
    <div className="fc-dropdown-multi">
      <button
        type="button"
        className="fc-dropdown-multi-button"
        data-testid="fc-dropdown-multi-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {summary}
      </button>
      {open && (
        <div
          className="fc-checkbox-popover"
          data-testid="fc-dropdown-multi-popover"
          role="dialog"
          aria-label="Filter values"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        >
          <input
            type="search"
            className="fc-search"
            data-testid="fc-dropdown-search"
            aria-label="Search values"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Checklist
            filter={filter}
            domain={domain}
            loading={loading}
            failed={failed}
            update={update}
            query={query}
          />
        </div>
      )}
    </div>
  );
}

function SingleValueSelect({
  filter,
  domain,
  loading,
  failed,
  update,
}: {
  filter: Filter;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
}) {
  const { selected, values: all } = mergedDomainValues(filter, domain);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const current = !filter.exclude && selected.size > 0
    ? [...selected][0]
    : '';
  // the chosen member stays listed even when the search hides it
  const values = needle ? all.filter((value) => memberLabel(filter, value).toLowerCase().includes(needle) || value === current) : all;

  return (
    <div className="fc-single-select">
      <input
        type="search"
        className="fc-search"
        data-testid="fc-dropdown-single-search"
        aria-label="Search values"
        placeholder="Search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <select
        aria-label="Filter value"
        data-testid="fc-dropdown-select"
        value={current}
        onChange={(event) => {
          const value = event.target.value;
          update({
            ...filter,
            values: value === '' ? [] : [value],
            exclude: false,
          });
        }}
      >
        <option value="">(All)</option>
        {values.map((value) => (
          <option key={value} value={value} title={memberLabel(filter, value)}>
            {memberLabel(filter, value)}
          </option>
        ))}
      </select>
      <DomainStatus
        loading={loading}
        failed={failed}
        empty={values.length === 0}
      />
    </div>
  );
}

function SingleValueSlider({
  filter,
  domain,
  loading,
  failed,
  update,
}: {
  filter: Filter;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
}) {
  const { selected, values } = mergedDomainValues(filter, domain);
  const at = !filter.exclude && selected.size > 0 ? values.indexOf([...selected][0]!) : -1;
  const index = at < 0 ? 0 : at;
  const current = values[index];

  return (
    <div className="fc-single-slider">
      <input
        type="range"
        aria-label="Filter value"
        data-testid="fc-single-slider"
        min={0}
        max={Math.max(0, values.length - 1)}
        step={1}
        value={index}
        disabled={values.length === 0}
        onChange={(event) => {
          const value = values[Number(event.target.value)];
          if (value !== undefined) update({ ...filter, values: [value], exclude: false });
        }}
      />
      <div className="fc-slider-labels">
        <span className="fc-slider-value" data-testid="fc-slider-value" title={current}>
          {at < 0 ? '(All)' : current}
        </span>
        <button
          type="button"
          className="fc-slider-all"
          data-testid="fc-slider-all"
          onClick={() => update({ ...filter, values: [], exclude: false })}
        >
          All
        </button>
      </div>
      <DomainStatus loading={loading} failed={failed} empty={values.length === 0} />
    </div>
  );
}

function WildcardEditor({
  filter,
  update,
}: {
  filter: Filter;
  update: UpdateFilter;
}) {
  return (
    <div className="fc-wildcard">
      <input
        type="text"
        aria-label="Wildcard value"
        data-testid="fc-wildcard-input"
        placeholder="Wildcard match"
        value={filter.wildcard?.value ?? ''}
        onChange={(event) =>
          update({
            ...filter,
            kind: 'wildcard',
            wildcard: {
              match: filter.wildcard?.match ?? 'contains',
              value: event.target.value,
            },
          })
        }
      />
    </div>
  );
}

function CategoricalEditor({
  filter,
  index,
  domain,
  loading,
  failed,
  update,
}: {
  filter: Filter;
  index: number;
  domain: string[];
  loading: boolean;
  failed: boolean;
  update: UpdateFilter;
}) {
  switch (filter.mode) {
    case 'single':
      return (
        <SingleValueList
          filter={filter}
          index={index}
          domain={domain}
          loading={loading}
          failed={failed}
          update={update}
        />
      );
    case 'dropdown_multi':
      return (
        <DropdownMultiChecklist
          filter={filter}
          domain={domain}
          loading={loading}
          failed={failed}
          update={update}
        />
      );
    case 'dropdown':
      return (
        <SingleValueSelect
          filter={filter}
          domain={domain}
          loading={loading}
          failed={failed}
          update={update}
        />
      );
    case 'single_slider':
      return (
        <SingleValueSlider
          filter={filter}
          domain={domain}
          loading={loading}
          failed={failed}
          update={update}
        />
      );
    case 'wildcard':
      return <WildcardEditor filter={filter} update={update} />;
    case 'multi':
    default:
      return (
        <Checklist
          filter={filter}
          domain={domain}
          loading={loading}
          failed={failed}
          update={update}
        />
      );
  }
}

function numericBound(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseBound(value: string): number | string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : trimmed;
}

function RangeEditor({
  filter,
  update,
}: {
  filter: Filter;
  update: UpdateFilter;
}) {
  const min = numericBound(filter.min);
  const max = numericBound(filter.max);
  const low = Math.min(0, min ?? 0, max ?? 0);
  let high = Math.max(100, min ?? 100, max ?? 100);
  if (high <= low) high = low + 100;
  const nonNumeric =
    (filter.min != null && min === null) ||
    (filter.max != null && max === null);
  const inputType = nonNumeric ? 'text' : 'number';

  return (
    <div className="fc-range">
      <div className="fc-sliders">
        <input
          type="range"
          aria-label="Minimum slider"
          min={low}
          max={high}
          step={(high - low) / 100}
          value={min ?? low}
          disabled={nonNumeric}
          onChange={(event) =>
            update(
              setRange(filter, Number(event.target.value), filter.max ?? null),
            )
          }
        />
        <input
          type="range"
          aria-label="Maximum slider"
          min={low}
          max={high}
          step={(high - low) / 100}
          value={max ?? high}
          disabled={nonNumeric}
          onChange={(event) =>
            update(
              setRange(filter, filter.min ?? null, Number(event.target.value)),
            )
          }
        />
      </div>
      <div className="fc-readout" data-testid="fc-readout">
        <span>{readoutText(filter.min ?? low)}</span>
        <span>{readoutText(filter.max ?? high)}</span>
      </div>
      <div className="fc-bounds">
        <label>
          <span>Min</span>
          <input
            aria-label="Minimum"
            type={inputType}
            step={nonNumeric ? undefined : 'any'}
            value={filter.min ?? ''}
            onChange={(event) =>
              update(
                setRange(
                  filter,
                  parseBound(event.target.value),
                  filter.max ?? null,
                ),
              )
            }
          />
        </label>
        <label>
          <span>Max</span>
          <input
            aria-label="Maximum"
            type={inputType}
            step={nonNumeric ? undefined : 'any'}
            value={filter.max ?? ''}
            onChange={(event) =>
              update(
                setRange(
                  filter,
                  filter.min ?? null,
                  parseBound(event.target.value),
                ),
              )
            }
          />
        </label>
      </div>
    </div>
  );
}

const RELATIVE_UNITS: RelativeDateFilter['unit'][] = [
  'day',
  'week',
  'month',
  'quarter',
  'year',
];

function RelativeEditor({
  filter,
  index,
  update,
}: {
  filter: Filter;
  index: number;
  update: UpdateFilter;
}) {
  const relative = filter.relative ?? {
    unit: 'day' as const,
    last: 7,
    anchor: 'today',
    includeCurrent: true,
  };
  const commit = (
    patch: Partial<
      Pick<RelativeDateFilter, 'unit' | 'last' | 'includeCurrent'>
    >
  ) =>
    update(
      setRelative(filter, {
        unit: relative.unit,
        last: relative.last,
        includeCurrent: relative.includeCurrent,
        ...patch,
      }),
    );

  return (
    <div className="fc-relative">
      <label className="fc-last">
        <span>Last N</span>
        <input
          aria-label="Last N"
          type="number"
          min={1}
          step={1}
          value={relative.last}
          onChange={(event) =>
            commit({
              last: Math.max(
                1,
                Math.round(Number(event.target.value) || 1),
              ),
            })
          }
        />
      </label>
      <div className="fc-units" role="radiogroup" aria-label="Date unit">
        {RELATIVE_UNITS.map((unit) => (
          <label key={unit}>
            <input
              type="radio"
              name={`filter-card-unit-${index}`}
              value={unit}
              checked={relative.unit === unit}
              onChange={() => commit({ unit })}
            />
            {unit.charAt(0).toUpperCase() + unit.slice(1)}
          </label>
        ))}
      </div>
      <label className="fc-include">
        <input
          type="checkbox"
          checked={relative.includeCurrent}
          onChange={(event) =>
            commit({ includeCurrent: event.target.checked })
          }
        />
        Include current
      </label>
    </div>
  );
}

function domainUsable(domain: string[]): boolean {
  const values = domain.filter((value) => value !== '');
  if (!values.length) return false;
  return (
    values.every((value) => Number.isFinite(Number(value))) ||
    values.every((value) => !Number.isNaN(Date.parse(value)))
  );
}

function readoutText(value: unknown): string {
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  return text;
}

export function FilterCard({ filter, index, onEdit, sheetName }: FilterCardProps) {
  const workbook = useStore((state) => state.workbook);
  const sheet = useStore(
    (state) => state.workbook.sheets[sheetName ?? state.activeTab],
  );
  const parameterValues = useStore(
    (state) => state.parameterValues as Record<string, ParameterValue>,
  );
  const storeUpdateFilter = useStore((state) => state.updateFilter);
  const storeRemoveFilter = useStore((state) => state.removeFilter);
  // The store edits the active tab's sheet; a dashboard filter zone edits its own sheet.
  const inSheet = <A extends unknown[]>(fn: (...args: A) => void) =>
    sheetName === undefined
      ? fn
      : (...args: A) => {
          const previous = useStore.getState().activeTab;
          useStore.setState({ activeTab: sheetName });
          try {
            fn(...args);
          } finally {
            useStore.setState({ activeTab: previous });
          }
        };
  const updateFilter = inSheet(storeUpdateFilter);
  const removeFilter = inSheet(storeRemoveFilter);
  const [menuOpen, setMenuOpen] = useState(false);
  // Show Apply Button: edits are held here until OK.
  const [draft, setDraft] = useState<Filter | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [fetchedDomain, setFetchedDomain] = useState<string[]>([]);
  const [domainLoading, setDomainLoading] = useState(false);
  const [domainFailed, setDomainFailed] = useState(false);

  const datasource = sheet?.datasource;
  const datasources = workbook.datasources;
  const calcs = workbook.calcs;
  const parameters = workbook.parameters;
  const isMeasureNames = filter.field.field === MEASURE_NAMES;
  // Measure Names members are local workbook metadata, in measureValues card
  // order. They must never be loaded through either server-side domain loader.
  const measureNamesDomain = isMeasureNames && sheet
    ? sheet.measureValues.map((pill) => pillLabel(pill))
    : [];
  const domain = isMeasureNames ? measureNamesDomain : fetchedDomain;
  const loading = !isMeasureNames && domainLoading;
  const failed = !isMeasureNames && domainFailed;
  const otherFilters = sheet
    ? sheet.filters.filter((_, filterIndex) => filterIndex !== index)
    : [];
  const relevantPill: Pill = { ...filter.field, agg: 'NONE' };
  const relevantKey = sheet && filter.onlyRelevant && !isMeasureNames
    ? relevantValuesKey(workbook, sheet, relevantPill, otherFilters)
    : '';

  useEffect(() => {
    if (
      isMeasureNames ||
      !filter.show ||
      (filter.kind !== 'categorical' && filter.kind !== 'range') ||
      !datasource ||
      !sheet
    ) {
      return;
    }

    let active = true;
    let pending: Promise<string[]>;

    if (filter.onlyRelevant) {
      pending = loadRelevantValues(
        workbook,
        sheet,
        relevantPill,
        otherFilters,
      );
    } else {
      const querySheet = emptySheet(datasource);
      querySheet.rows = [filter.field];
      const request: RunQueryRequest = {
        workbook: { datasources, calcs, parameters },
        sheet: querySheet,
        parameterValues,
      };
      pending = loadDistinctValues(request);
    }

    setFetchedDomain([]);
    setDomainLoading(true);
    setDomainFailed(false);
    pending.then(
      (values) => {
        if (!active) return;
        setFetchedDomain(values);
        setDomainLoading(false);
      },
      () => {
        if (!active) return;
        setFetchedDomain([]);
        setDomainLoading(false);
        setDomainFailed(true);
      },
    );

    return () => {
      active = false;
    };
    // relevantKey contains the workbook and sheet inputs used by the relevant
    // loader. Depending on that JSON key rather than sheet object identity
    // avoids refetching when only this filter's own selected values change.
  }, [
    datasource,
    datasources,
    calcs,
    parameters,
    parameterValues,
    filter.field,
    filter.kind,
    filter.show,
    filter.onlyRelevant,
    index,
    relevantKey,
    isMeasureNames,
  ]);

  if (!filter.show) return null;

  const live = filter.applyButton ? draft ?? filter : filter;
  const update: UpdateFilter = (next) => (filter.applyButton ? setDraft({ ...next, applyButton: true }) : updateFilter(index, next));
  const name = filter.card?.title || filter.field.alias || displayFieldName(filter.field.field);
  const menuAction = (action: () => void) => {
    setMenuOpen(false);
    action();
  };
  const numericDomain = domain.map((value) => Number(value)).filter((value) => Number.isFinite(value));
  const isDateRange = domain.length > 0 && numericDomain.length === 0;
  const domainLo = numericDomain.length ? Math.min(...numericDomain) : null;
  const domainHi = numericDomain.length ? Math.max(...numericDomain) : null;
  const modeOptions = filter.kind === 'categorical'
    ? CATEGORICAL_MODE_OPTIONS
    : filter.kind === 'range'
      ? RANGE_MODE_OPTIONS
      : [];

  return (
    <section
      className="filter-card"
      data-testid="filter-card"
      data-filter-kind={filter.kind}
      style={{ ...(filter.card?.width ? { width: filter.card.width, maxWidth: 'none' } : {}), ...fontStyle(filter.card?.font) }}
      aria-label={`${name} filter card`}
    >
      <div className="fc-title">
        <span
          className={`fc-pill ${
            filter.field.discrete ? 'fc-discrete' : 'fc-continuous'
          }`}
          title={name}
          style={fontStyle(filter.card?.titleFont)}
        >
          {name}
        </span>
        {filter.context && <span className="fc-context">Context</span>}
        <div
          className="fc-menu"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setMenuOpen(false);
          }}
        >
          <button
            type="button"
            className="fc-menu-button"
            aria-label="Filter options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          {menuOpen && (
            <div className="fc-dropdown" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => menuAction(() => onEdit?.(index))}
              >
                Edit Filter…
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={filter.show}
                data-testid="fc-show"
                onClick={() =>
                  menuAction(() =>
                    updateFilter(index, { show: !filter.show }),
                  )
                }
              >
                Show Filter
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-clear"
                onClick={() =>
                  menuAction(() =>
                    updateFilter(index, clearFilterPatch(filter)),
                  )
                }
              >
                Clear Filter
              </button>
              {modeOptions.map((option) => (
                <button
                  type="button"
                  role="menuitem"
                  key={option.mode}
                  data-testid={`fc-mode-${option.mode}`}
                  onClick={() =>
                    menuAction(() =>
                      updateFilter(index, { mode: option.mode }),
                    )
                  }
                >
                  {option.label}
                </button>
              ))}
              {filter.kind === 'range' && !isDateRange &&
                ([
                  ['range', 'Range of Values', { min: filter.min ?? domainLo, max: filter.max ?? domainHi, special: undefined }],
                  ['atleast', 'At Least', { min: filter.min ?? domainLo, max: null, special: undefined }],
                  ['atmost', 'At Most', { min: null, max: filter.max ?? domainHi, special: undefined }],
                  ['special', 'Special (Non-null values)', { min: null, max: null, special: 'non_null' as const }],
                ] as const).map(([key, label, patch]) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={key}
                    data-testid={`fc-range-${key}`}
                    onClick={() => menuAction(() => updateFilter(index, patch))}
                  >
                    {label}
                  </button>
                ))}
              {filter.kind === 'categorical' && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="fc-relevant"
                  onClick={() =>
                    menuAction(() =>
                      updateFilter(index, {
                        onlyRelevant: !filter.onlyRelevant,
                      }),
                    )
                  }
                >
                  Show only relevant values
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                data-testid="fc-include-null"
                onClick={() =>
                  menuAction(() =>
                    updateFilter(index, {
                      includeNull: !filter.includeNull,
                    }),
                  )
                }
              >
                Include Null
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-apply-all"
                onClick={() =>
                  menuAction(() => updateFilter(index, { applyTo: 'all' }))
                }
              >
                Apply to All Worksheets Using This Data Source
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-apply-this"
                onClick={() =>
                  menuAction(() => updateFilter(index, { applyTo: 'this' }))
                }
              >
                Apply to This Worksheet Only
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-context"
                onClick={() =>
                  menuAction(() =>
                    updateFilter(index, { context: !filter.context }),
                  )
                }
              >
                {filter.context ? 'Remove from Context' : 'Add to Context'}
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={Boolean(filter.applyButton)}
                data-testid="fc-apply-button"
                onClick={() =>
                  menuAction(() => {
                    setDraft(null);
                    updateFilter(index, { applyButton: !filter.applyButton });
                  })
                }
              >
                Show Apply Button
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-format"
                onClick={() => menuAction(() => setFormatting(true))}
              >
                Format…
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="fc-customize"
                onClick={() => menuAction(() => setCustomizing(true))}
              >
                Customize…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => menuAction(() => removeFilter(index))}
              >
                Remove
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  menuAction(() => update({ ...filter, show: false }))
                }
              >
                Hide Card
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="fc-body">
        {live.kind === 'categorical' && (
          <CategoricalEditor
            filter={live}
            index={index}
            domain={domain}
            loading={loading}
            failed={failed}
            update={update}
          />
        )}
        {live.kind === 'wildcard' && (
          <WildcardEditor filter={live} update={update} />
        )}
        {live.kind === 'range' &&
          (domain.length > 0 && domainUsable(domain) ? (
            <DomainRange filter={live} domain={domain} update={update} />
          ) : (
            <RangeEditor filter={live} update={update} />
          ))}
        {live.kind === 'relative_date' && (
          <RelativeEditor filter={live} index={index} update={update} />
        )}
        {(live.kind === 'top' || live.kind === 'condition') && (
          <p className="fc-summary">{describeFilter(live)}</p>
        )}
      </div>
      {customizing && (
        <div className="fc-customize" data-testid="fc-customize-form">
          <label>
            Title
            <input
              data-testid="fc-title-input"
              aria-label="Card title"
              defaultValue={filter.card?.title ?? ''}
              placeholder={filter.field.alias || displayFieldName(filter.field.field)}
              onChange={(event) =>
                updateFilter(index, { card: { ...filter.card, title: event.target.value || undefined } })
              }
            />
          </label>
          <label>
            Width
            <input
              type="number"
              min={120}
              max={600}
              step={10}
              data-testid="fc-width-input"
              aria-label="Card width"
              defaultValue={filter.card?.width ?? ''}
              placeholder="auto"
              onChange={(event) => {
                const width = Number(event.target.value);
                updateFilter(index, {
                  card: { ...filter.card, width: Number.isFinite(width) && width >= 120 ? width : undefined },
                });
              }}
            />
          </label>
          <button type="button" data-testid="fc-customize-done" onClick={() => setCustomizing(false)}>
            Done
          </button>
        </div>
      )}
      {formatting && (
        <TextFormatDialog
          heading="Format Filter Card"
          value={{ title: filter.card?.title, titleFont: filter.card?.titleFont, labelFont: filter.card?.font }}
          defaultTitle={filter.field.alias || displayFieldName(filter.field.field)}
          onSave={(value) => {
            updateFilter(index, { card: { ...filter.card, title: value.title, titleFont: value.titleFont, font: value.labelFont } });
            setFormatting(false);
          }}
          onClose={() => setFormatting(false)}
        />
      )}
      {filter.applyButton && (
        <div className="fc-apply-bar" data-testid="fc-apply-bar">
          <button
            type="button"
            data-testid="fc-apply-ok"
            disabled={!draft}
            onClick={() => {
              if (draft) updateFilter(index, draft);
              setDraft(null);
            }}
          >
            OK
          </button>
          <button type="button" data-testid="fc-apply-cancel" disabled={!draft} onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

export function FilterCards({ onEdit }: FilterCardsProps = {}) {
  const sheet = useStore((state) => state.workbook.sheets[state.activeTab]);
  if (!sheet) return null;

  return (
    <div className="filter-cards">
      {sheet.filters.map((filter, index) =>
        filter.show ? (
          <FilterCard
            key={`${index}-${filter.field.field}`}
            filter={filter}
            index={index}
            onEdit={onEdit}
          />
        ) : null,
      )}
    </div>
  );
}
