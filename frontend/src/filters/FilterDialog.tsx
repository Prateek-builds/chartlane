// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { datePartLabel } from '../datePartLabel';
import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { runQueryCached } from '../api';
import { useStore } from '../store';
import { emptySheet, MEASURE_NAMES, pillFor, pillLabel } from '../types';
import type {
  Agg,
  Field,
  Filter,
  ParameterValue,
  Pill,
  RelativeDateFilter,
  ScalarValue,
} from '../types';
import {
  setRange,
  setRelative,
  setTop,
  toggleContext,
  toggleValue,
} from './filterLogic';
import { ConditionEditor } from './ConditionEditor';
import { FilterOptions } from './FilterOptions';
import { DateFilterPanel } from './DateFilterPanel';
import './FilterDialog.css';

export interface FilterDialogProps {
  open: boolean;
  filterIndex: number;
  onClose: () => void;
  /** Called when the dialog is dismissed without OK (Cancel, Escape, backdrop). */
  onCancel?: () => void;
}

type Tab = 'general' | 'condition' | 'relative' | 'top' | 'wildcard';
type RelativeUnit = RelativeDateFilter['unit'];
type RelativeSettings = Pick<
  RelativeDateFilter,
  'unit' | 'last' | 'includeCurrent'
>;

const AGGREGATES: Agg[] = [
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COUNT',
  'COUNTD',
  'MEDIAN',
];

function strings(values?: ScalarValue[] | null): string[] {
  return (values ?? [])
    .filter((value) => value !== null)
    .map((value) => String(value));
}

function finiteNumber(value: number | string | null | undefined) {
  if (value == null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function topPill(field: Field): Pill {
  return {
    ...pillFor(field),
    agg: field.role === 'measure' ? 'SUM' : 'COUNT',
    discrete: false,
  };
}

function queryParameterValues(
  values: Record<string, unknown>,
): Record<string, ParameterValue> {
  const result: Record<string, ParameterValue> = {};
  for (const [name, value] of Object.entries(values)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      result[name] = value;
    }
  }
  return result;
}

/** Loads the domain by querying a sheet whose only shelf content is this pill. */
export async function fetchDistinct(
  pill: Pill,
  options: { datasource?: string; ignoreDatasourceFilters?: boolean } = {},
): Promise<string[]> {
  const state = useStore.getState();
  const source = state.workbook.sheets[state.activeTab];
  if (!source) return [];

  if (pill.field === MEASURE_NAMES) {
    return source.measureValues.map((measure) => pillLabel(measure));
  }

  const result = await runQueryCached({
    workbook: {
      // Editing data source filters must list every member, not just those the filters let through.
      datasources: options.ignoreDatasourceFilters
        ? state.workbook.datasources.map((d) => ({ ...d, filters: [] }))
        : state.workbook.datasources,
      calcs: state.workbook.calcs,
      parameters: state.workbook.parameters,
    },
    sheet: {
      ...emptySheet(options.datasource ?? source.datasource),
      title: source.title,
      rows: [pill],
    },
    parameterValues: queryParameterValues(state.parameterValues),
  });

  const values = new Set<string>();
  for (const row of result.rows) {
    if (row.length) values.add(row[0] === null ? 'null' : String(row[0]));
  }
  return [...values].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

export function FilterDialog({
  open,
  filterIndex,
  onClose,
  onCancel,
}: FilterDialogProps) {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const fields = useStore((state) => state.fields);
  const updateFilter = useStore((state) => state.updateFilter);

  const sheet = workbook.sheets[activeTab];
  const original = sheet?.filters[filterIndex];
  const isMeasureNames = original?.field.field === MEASURE_NAMES;
  const field =
    sheet && original
      ? fields[sheet.datasource]?.find(
          (candidate) => candidate.name === original.field.field,
        )
      : undefined;
  const isDate =
    !isMeasureNames &&
    (field?.type === 'date' ||
      field?.type === 'datetime' ||
      Boolean(original?.field.date));
  const isString = field?.type === 'string';
  const canCondition = Boolean(
    original && !isMeasureNames && original.field.discrete,
  );
  const canWildcard = Boolean(
    original &&
      !isMeasureNames &&
      !isDate &&
      original.field.discrete &&
      field?.role !== 'measure',
  );
  const categorical = Boolean(
    original &&
      (isMeasureNames ||
        original.kind === 'categorical' ||
        (original.kind === 'condition' && canCondition) ||
        (original.kind === 'wildcard' && canWildcard) ||
        (original.kind === 'top' &&
          !isDate &&
          (field?.role === 'dimension' || original.field.discrete))),
  );

  const [draft, setDraft] = useState<Filter | null>(null);
  const [tab, setTab] = useState<Tab>('general');
  // Measure filters: the four ways to say it (Range of values / At least / At most / Special values).
  const [rangeMode, setRangeMode] = useState<'range' | 'atleast' | 'atmost' | 'special' | null>(null);
  const [domain, setDomain] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  // General tab: pick members from the list, type / paste a custom list, or use all members.
  const [listMode, setListMode] = useState<'select' | 'custom' | 'all'>('select');
  const [customText, setCustomText] = useState('');
  const [listScroll, setListScroll] = useState(0);

  useEffect(() => {
    if (!open || !original) return;
    setDraft(
      original.kind === 'wildcard'
        ? {
            ...original,
            wildcard: original.wildcard ?? {
              match: 'contains',
              value: '',
            },
          }
        : original,
    );
    setTab(
      isMeasureNames
        ? 'general'
        : original.kind === 'condition' && canCondition
          ? 'condition'
          : original.kind === 'top'
            ? 'top'
            : original.kind === 'wildcard' && canWildcard
                ? 'wildcard'
                : 'general',
    );
    setSearch('');
    setListScroll(0);
  }, [
    open,
    filterIndex,
    original,
    isDate,
    isMeasureNames,
    canCondition,
    canWildcard,
  ]);

  useEffect(() => {
    if (!open || !original || !categorical) return;
    if (isMeasureNames) {
      setLoading(false);
      setLoadError('');
      setDomain([]);
      return;
    }

    let active = true;
    setLoading(true);
    setLoadError('');
    setDomain([]);

    fetchDistinct(original.field).then(
      (values) => {
        if (!active) return;
        setDomain(values);
        setLoading(false);
      },
      (error: unknown) => {
        if (!active) return;
        setLoadError(
          error instanceof Error ? error.message : 'Unable to load values',
        );
        setLoading(false);
      },
    );

    return () => {
      active = false;
    };
  }, [open, filterIndex, original, categorical, isMeasureNames]);

  // A measure filter opens with the field's own MIN and MAX in the boxes (Tableau's full range), not empty.
  useEffect(() => {
    if (!open || !original || categorical || isDate || isMeasureNames) return;
    if (original.min != null || original.max != null || original.kind !== 'range') return;
    let live = true;
    const pill = (agg: 'MIN' | 'MAX'): Pill => ({ ...original.field, agg, discrete: false, date: null, tableCalc: null, alias: null });
    const state = useStore.getState();
    const source = state.workbook.sheets[state.activeTab];
    if (!source) return;
    // A filter on an aggregated pill (SUM(Sales)) ranges over that aggregate at the view's level (Category totals),
    // not over the raw rows: query the view and take the extent of its measure column. When the view does not
    // show that measure (an empty sheet), fall back to the field's own MIN and MAX.
    const workbookPart = { datasources: state.workbook.datasources, calcs: state.workbook.calcs, parameters: state.workbook.parameters };
    const params = queryParameterValues(state.parameterValues);
    const apply = (lo: number, hi: number) => {
      if (!live || !Number.isFinite(lo) || !Number.isFinite(hi)) return false;
      setDraft((current) => (current && current.min == null && current.max == null ? setRange(current, lo, hi) : current));
      return true;
    };
    const rawRange = () =>
      runQueryCached({ workbook: workbookPart, sheet: { ...emptySheet(source.datasource), rows: [pill('MIN'), pill('MAX')] }, parameterValues: params }).then(
        (result) => void apply(Number(result.rows[0]?.[0]), Number(result.rows[0]?.[1])),
        () => undefined,
      );
    if (original.field.agg !== 'NONE' && source.rows.length + source.columns.length > 0) {
      // The engine's own answer (min and max of the aggregate at the sheet's level of detail) when it has the
      // endpoint; otherwise the view's query below gives the same range.
      void fetch('/api/measure-range', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-ChartLane-Client': 'web' },
        body: JSON.stringify({ workbook: workbookPart, sheet: source, pill: { field: original.field.field, agg: original.field.agg }, parameterValues: params }),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error('no endpoint');
          const body = (await response.json()) as { min?: unknown; max?: unknown };
          if (!apply(Number(body.min), Number(body.max))) throw new Error('empty');
        })
        .catch(() => viewRange());
    } else {
      void rawRange();
    }
    function viewRange() {
      void runQueryCached({
        workbook: workbookPart,
        sheet: { ...source, filters: source.filters.filter((_, i) => i !== filterIndex) },
        parameterValues: params,
      }).then(
        (result) => {
          const index = result.columns.findIndex((c) => c.role === 'measure' && c.field === original.field.field);
          const values = index < 0 ? [] : result.rows.map((row) => Number(row[index])).filter(Number.isFinite);
          if (!values.length || !apply(Math.min(...values), Math.max(...values))) void rawRange();
        },
        () => void rawRange(),
      );
    }
    return () => {
      live = false;
    };
  }, [open, original, categorical, isDate, isMeasureNames, filterIndex]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel?.();
        onClose();
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, onClose, onCancel]);

  const availableFields = sheet ? fields[sheet.datasource] ?? [] : [];
  const measureNames = availableFields
    .filter((candidate) => candidate.role === 'measure')
    .map((candidate) => candidate.name);
  const defaultTopField =
    availableFields.find((candidate) => candidate.role === 'measure') ??
    availableFields[0];
  const fallbackBy: Pill = defaultTopField
    ? topPill(defaultTopField)
    : original
      ? {
          ...original.field,
          agg: original.field.agg === 'NONE' ? 'COUNT' : original.field.agg,
          discrete: false,
        }
      : {
          field: '',
          agg: 'SUM',
          discrete: false,
          date: null,
          tableCalc: null,
          alias: null,
        };

  const topBy = draft?.top?.by ?? fallbackBy;
  const topN = draft?.top?.n ?? 10;
  const topDirection = draft?.top?.direction ?? 'top';
  const topNParam = draft?.top?.nParam ?? null;
  const relative: RelativeSettings = draft?.relative ?? {
    unit: 'day',
    last: 7,
    includeCurrent: true,
  };

  const measureNamesDomain =
    isMeasureNames && sheet
      ? sheet.measureValues.map((pill) => pillLabel(pill))
      : [];
  const allValues = isMeasureNames
    ? measureNamesDomain
    : domain.length
      ? domain
      : [...new Set(strings(draft?.values))];
  const selectedValues = new Set(strings(draft?.values));
  const emptyIsAll = Boolean(
    draft &&
      original &&
      !draft.exclude &&
      selectedValues.size === 0 &&
      draft.values === original.values,
  );
  const filteredValues = allValues.filter((value) =>
    value.toLowerCase().includes(search.trim().toLowerCase()),
  );
  // Thousands of members: render only the rows in view (24px rows) plus a margin.
  const windowedList = filteredValues.length > 200;
  const windowedFrom = windowedList ? Math.max(0, Math.min(Math.floor(listScroll / 24) - 20, filteredValues.length - 100)) : 0;
  const windowedTo = windowedList ? Math.min(filteredValues.length, windowedFrom + 100) : filteredValues.length;

  const numericMin = finiteNumber(draft?.min);
  const numericMax = finiteNumber(draft?.max);
  let sliderMin = Math.min(0, numericMin ?? 0, numericMax ?? 100);
  let sliderMax = Math.max(100, numericMin ?? 0, numericMax ?? 100);
  if (sliderMin === sliderMax) sliderMax = sliderMin + 1;
  const lowerHandle = Math.min(
    sliderMax,
    Math.max(sliderMin, numericMin ?? sliderMin),
  );
  const upperHandle = Math.min(
    sliderMax,
    Math.max(sliderMin, numericMax ?? sliderMax),
  );
  const sliderStep = (sliderMax - sliderMin) / 100;

  // Tableau's rule: the ticked members are the ones the filter acts on. With Exclude ticked they are removed
  // from the view; without it they are kept.
  function changeValue(value: string) {
    if (!draft) return;
    const ticked = new Set(draft.exclude ? selectedValues : emptyIsAll ? allValues : selectedValues);
    if (ticked.has(value)) ticked.delete(value);
    else ticked.add(value);
    setDraft({ ...draft, kind: 'categorical', values: allValues.filter((v) => ticked.has(v)).concat([...ticked].filter((v) => !allValues.includes(v))), exclude: Boolean(draft.exclude) });
  }

  function selectAll(include: boolean) {
    if (!draft) return;
    setDraft({
      ...draft,
      kind: 'categorical',
      values: include ? [...allValues] : [],
      exclude: Boolean(draft.exclude),
    });
  }

  function changeExclude(exclude: boolean) {
    if (!draft) return;
    // The same ticks now mean "remove these" (or "keep these"); from the implicit All, nothing is ticked yet.
    setDraft({ ...draft, kind: 'categorical', values: emptyIsAll && exclude ? [] : draft.values, exclude });
  }

  function changeSpecial(raw: string) {
    if (!draft) return;
    if (raw === 'null' || raw === 'non_null') {
      setDraft({ ...draft, special: raw });
      return;
    }
    const next = { ...draft };
    delete next.special;
    setDraft(next);
  }

  const currentRangeMode: 'range' | 'atleast' | 'atmost' | 'special' =
    rangeMode ??
    (draft?.special
      ? 'special'
      : draft?.min != null && draft?.max == null
        ? 'atleast'
        : draft?.max != null && draft?.min == null
          ? 'atmost'
          : 'range');

  function chooseRangeMode(mode: 'range' | 'atleast' | 'atmost' | 'special') {
    if (!draft) return;
    setRangeMode(mode);
    const base = { ...draft };
    delete base.special;
    if (mode === 'special') {
      setDraft({ ...setRange(base, null, null), special: draft.special ?? 'non_null' });
    } else if (mode === 'atleast') {
      setDraft(setRange(base, draft.min ?? sliderMin, null));
    } else if (mode === 'atmost') {
      setDraft(setRange(base, null, draft.max ?? sliderMax));
    } else {
      setDraft(setRange(base, draft.min ?? sliderMin, draft.max ?? sliderMax));
    }
  }

  function changeRange(which: 'min' | 'max', raw: string) {
    if (!draft) return;
    const value = raw === '' ? null : Number(raw);
    setDraft(
      setRange(
        draft,
        which === 'min' ? value : draft.min ?? null,
        which === 'max' ? value : draft.max ?? null,
      ),
    );
  }

  function moveSlider(which: 'min' | 'max', raw: string) {
    if (!draft) return;
    const value = Number(raw);
    setDraft(
      which === 'min'
        ? setRange(draft, Math.min(value, upperHandle), draft.max ?? null)
        : setRange(draft, draft.min ?? null, Math.max(value, lowerHandle)),
    );
  }

  function updateRelative(patch: Partial<RelativeSettings>) {
    if (!draft) return;
    setDraft(
      setRelative(draft, {
        unit: patch.unit ?? relative.unit,
        last: patch.last ?? relative.last,
        includeCurrent: patch.includeCurrent ?? relative.includeCurrent,
      }),
    );
  }

  function updateTop(changes: {
    n?: number;
    nParam?: string | null;
    by?: Pill;
    direction?: 'top' | 'bottom';
  }) {
    if (!draft) return;
    const requestedN = changes.n ?? topN;
    const n = Number.isFinite(requestedN)
      ? Math.max(1, Math.round(requestedN))
      : 10;
    const next = setTop(
      draft,
      n,
      changes.by ?? topBy,
      changes.direction ?? topDirection,
    );
    const nParam = changes.nParam === undefined ? topNParam : changes.nParam;
    if (next.top) {
      setDraft({ ...next, top: { ...next.top, nParam } });
    }
  }

  function activateTab(nextTab: Tab) {
    if (isMeasureNames && nextTab !== 'general') return;
    setTab(nextTab);
    if (!draft) return;
    if (nextTab === 'condition') {
      setDraft({
        ...draft,
        kind: 'condition',
        condition: draft.condition ?? null,
      });
    } else if (nextTab === 'relative') {
      setDraft(setRelative(draft, relative));
    } else if (nextTab === 'top') {
      updateTop({});
    } else if (nextTab === 'wildcard') {
      setDraft({
        ...draft,
        kind: 'wildcard',
        wildcard: draft.wildcard ?? {
          match: 'contains',
          value: '',
        },
      });
    } else if (categorical) {
      setDraft({
        ...draft,
        kind: 'categorical',
        values: draft.values,
        exclude: Boolean(draft.exclude),
      });
    } else {
      setDraft(setRange(draft, draft.min ?? null, draft.max ?? null));
    }
  }

  if (!open || !draft || !original) return null;

  const numericParameters = workbook.parameters.filter(
    (parameter) =>
      parameter.type === 'integer' || parameter.type === 'real',
  );
  const aggregateOptions = AGGREGATES.includes(topBy.agg)
    ? AGGREGATES
    : [topBy.agg, ...AGGREGATES];

  return (
    <div
      className="filter-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel?.();
          onClose();
        }
      }}
    >
      <section
        className="filter-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="filter-dialog-title"
        data-testid="filter-dialog"
      >
        <header className="filter-dialog-header">
          <div id="filter-dialog-title" className="filter-dialog-title">
            <span>Filter</span>
            <span
              className={`filter-pill ${
                draft.field.discrete || categorical
                  ? 'discrete'
                  : 'continuous'
              }`}
            >
              {pillLabel(draft.field)}
            </span>
          </div>
          <button
            type="button"
            className="filter-icon-button"
            aria-label="Close"
            onClick={() => {
              onCancel?.();
              onClose();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="filter-tabs" role="tablist" aria-label="Filter type">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'general'}
            className={tab === 'general' ? 'active' : ''}
            onClick={() => activateTab('general')}
          >
            General
          </button>
          {canCondition && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'condition'}
              className={tab === 'condition' ? 'active' : ''}
              data-testid="filter-tab-condition"
              onClick={() => activateTab('condition')}
            >
              Condition
            </button>
          )}
          {!isMeasureNames && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'top'}
              className={tab === 'top' ? 'active' : ''}
              onClick={() => activateTab('top')}
            >
              Top
            </button>
          )}
          {canWildcard && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wildcard'}
              className={tab === 'wildcard' ? 'active' : ''}
              onClick={() => activateTab('wildcard')}
            >
              Wildcard
            </button>
          )}
        </div>

        <div className="filter-dialog-body">
          {tab === 'general' && isDate && draft && (
            <DateFilterPanel
              filter={draft}
              onChange={setDraft}
              fetchValues={fetchDistinct}
            />
          )}

          {tab === 'general' &&
            !isDate &&
            (categorical ? (
              <div className="filter-general">
                <div className="filter-list-mode" role="radiogroup" aria-label="Values to filter">
                  {(
                    [
                      ['all', 'Use all'],
                      ['custom', 'Custom value list'],
                      ['select', 'Select from list'],
                    ] as const
                  ).map(([mode, label]) => (
                    <label key={mode}>
                      <input
                        type="radio"
                        name="filter-list-mode"
                        data-testid={`filter-list-${mode}`}
                        checked={listMode === mode}
                        onChange={() => {
                          setListMode(mode);
                          if (mode === 'all') setDraft({ ...draft, kind: 'categorical', values: [], exclude: false });
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {listMode === 'custom' && (
                  <textarea
                    className="filter-custom-list"
                    data-testid="filter-custom-text"
                    aria-label="Custom value list"
                    placeholder="One value per line (or comma separated)"
                    rows={6}
                    value={customText}
                    onChange={(event) => {
                      const text = event.target.value;
                      setCustomText(text);
                      const values = text.split(/[\n,;]+/).map((v) => v.trim()).filter(Boolean);
                      setDraft({ ...draft, kind: 'categorical', values, exclude: Boolean(draft.exclude) });
                    }}
                  />
                )}
                {listMode === 'select' && (
                <>
                <div className="filter-toolbar">
                  <label className="filter-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      aria-label="Search values"
                      value={search}
                      placeholder="Search values"
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setListScroll(0);
                      }}
                    />
                  </label>
                  <div className="filter-selection-actions">
                    <button
                      type="button"
                      disabled={!allValues.length}
                      onClick={() => selectAll(true)}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      disabled={!allValues.length}
                      onClick={() => selectAll(false)}
                    >
                      None
                    </button>
                    <label className="filter-exclude">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.exclude)}
                        onChange={(event) =>
                          changeExclude(event.target.checked)
                        }
                      />
                      Exclude
                    </label>
                  </div>
                </div>
                {loading && <div className="filter-status">Loading values…</div>}
                {loadError && (
                  <div className="filter-error" role="alert">
                    {loadError}
                  </div>
                )}
                <div
                  key={search}
                  className="filter-values"
                  data-testid="filter-values-list"
                  data-windowed={filteredValues.length > 200 ? 'true' : undefined}
                  style={filteredValues.length > 200 ? { maxHeight: 280, overflowY: 'auto' } : undefined}
                  onScroll={filteredValues.length > 200 ? (event) => setListScroll(event.currentTarget.scrollTop) : undefined}
                >
                  {windowedFrom > 0 && <div aria-hidden="true" style={{ height: windowedFrom * 24 }} />}
                  {filteredValues.slice(windowedFrom, windowedTo).map((value) => (
                    <label className="filter-value" key={value} style={windowedList ? { height: 24, boxSizing: 'border-box' } : undefined}>
                      <input
                        type="checkbox"
                        data-testid={`filter-value-${value}`}
                        checked={draft.exclude ? selectedValues.has(value) : emptyIsAll || selectedValues.has(value)}
                        onChange={() => changeValue(value)}
                      />
                      <span>{draft.field.date?.mode === 'part' ? datePartLabel(draft.field.date.part, value) : value}</span>
                    </label>
                  ))}
                  {windowedTo < filteredValues.length && <div aria-hidden="true" style={{ height: (filteredValues.length - windowedTo) * 24 }} />}
                  {!loading && !filteredValues.length && (
                    <div className="filter-status">No values</div>
                  )}
                </div>
                </>
                )}
              </div>
            ) : (
              <div className="filter-range">
                {draft.kind === 'range' && field?.role === 'measure' && (
                  <div className="filter-range-mode" role="radiogroup" aria-label="Filter type">
                    {(
                      [
                        ['range', 'Range of values'],
                        ['atleast', 'At least'],
                        ['atmost', 'At most'],
                        ['special', 'Special'],
                      ] as const
                    ).map(([mode, label]) => (
                      <label key={mode}>
                        <input
                          type="radio"
                          name="range-mode"
                          data-testid={`filter-mode-${mode}`}
                          checked={currentRangeMode === mode}
                          onChange={() => chooseRangeMode(mode)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                )}
                <div className="filter-range-inputs" style={currentRangeMode === 'special' ? { display: 'none' } : undefined}>
                  <label style={currentRangeMode === 'atmost' ? { display: 'none' } : undefined}>
                    Minimum
                    <input
                      aria-label="Minimum"
                      type="number"
                      step="any"
                      value={draft.min ?? ''}
                      onChange={(event) =>
                        changeRange('min', event.target.value)
                      }
                    />
                  </label>
                  <label style={currentRangeMode === 'atleast' ? { display: 'none' } : undefined}>
                    Maximum
                    <input
                      aria-label="Maximum"
                      type="number"
                      step="any"
                      value={draft.max ?? ''}
                      onChange={(event) =>
                        changeRange('max', event.target.value)
                      }
                    />
                  </label>
                </div>
                <div className="filter-dual-slider">
                  <input
                    aria-label="Minimum slider"
                    type="range"
                    min={sliderMin}
                    max={sliderMax}
                    step={sliderStep}
                    value={lowerHandle}
                    onChange={(event) =>
                      moveSlider('min', event.target.value)
                    }
                  />
                  <input
                    aria-label="Maximum slider"
                    type="range"
                    min={sliderMin}
                    max={sliderMax}
                    step={sliderStep}
                    value={upperHandle}
                    onChange={(event) =>
                      moveSlider('max', event.target.value)
                    }
                  />
                </div>
                {draft.kind === 'range' && field?.role === 'measure' && (currentRangeMode === 'special') && (
                  <label className="filter-special-values">
                    Special values
                    <select
                      aria-label="Special values"
                      data-testid="filter-special"
                      value={draft.special ?? 'none'}
                      onChange={(event) => changeSpecial(event.target.value)}
                    >
                      <option value="none">None</option>
                      <option value="null">Null values</option>
                      <option value="non_null">Non-null values</option>
                    </select>
                  </label>
                )}
              </div>
            ))}

          {tab === 'condition' && canCondition && (
            <ConditionEditor
              measures={measureNames}
              value={draft.condition}
              onChange={(formula) =>
                setDraft({
                  ...draft,
                  kind: 'condition',
                  condition: formula,
                })
              }
            />
          )}

          {tab === 'top' && !isMeasureNames && (
            <div className="filter-form-grid filter-top-form">
              <label>
                Direction
                <select
                  aria-label="Direction"
                  value={topDirection}
                  onChange={(event) =>
                    updateTop({
                      direction: event.target.value as 'top' | 'bottom',
                    })
                  }
                >
                  <option value="top">Top</option>
                  <option value="bottom">Bottom</option>
                </select>
              </label>
              <label>
                N
                <input
                  aria-label="N"
                  type="number"
                  min={1}
                  step={1}
                  disabled={Boolean(topNParam)}
                  value={topN}
                  onChange={(event) =>
                    updateTop({
                      n: Math.max(1, Number(event.target.value) || 1),
                    })
                  }
                />
              </label>
              <label>
                N parameter
                <select
                  aria-label="N parameter"
                  value={topNParam ?? ''}
                  onChange={(event) => {
                    const name = event.target.value;
                    const parameter = workbook.parameters.find(
                      (candidate) => candidate.name === name,
                    );
                    updateTop({
                      nParam: name || null,
                      n:
                        parameter && typeof parameter.value === 'number'
                          ? parameter.value
                          : topN,
                    });
                  }}
                >
                  <option value="">Fixed number</option>
                  {numericParameters.map((parameter) => (
                    <option key={parameter.name} value={parameter.name}>
                      {parameter.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                By field
                <select
                  aria-label="By field"
                  value={topBy.field}
                  onChange={(event) => {
                    const selected = availableFields.find(
                      (candidate) => candidate.name === event.target.value,
                    );
                    if (selected) updateTop({ by: topPill(selected) });
                  }}
                >
                  {topBy.field &&
                    !availableFields.some(
                      (candidate) => candidate.name === topBy.field,
                    ) && <option value={topBy.field}>{topBy.field}</option>}
                  {availableFields.map((candidate) => (
                    <option key={candidate.name} value={candidate.name}>
                      {candidate.name}
                    </option>
                  ))}
                  {!availableFields.length && !topBy.field && (
                    <option value="">No fields available</option>
                  )}
                </select>
              </label>
              <label>
                Aggregate
                <select
                  aria-label="Aggregate"
                  value={topBy.agg}
                  onChange={(event) =>
                    updateTop({
                      by: {
                        ...topBy,
                        agg: event.target.value as Agg,
                        discrete: false,
                      },
                    })
                  }
                >
                  {aggregateOptions.map((aggregate) => (
                    <option key={aggregate} value={aggregate}>
                      {aggregate}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {tab === 'wildcard' && canWildcard && (
            <div className="filter-status">
              Configure the wildcard match and value below.
            </div>
          )}
        </div>

        <FilterOptions
          filter={draft}
          sheetNames={Object.keys(workbook.sheets)}
          isString={isString}
          isDate={isDate}
          onChange={(patch) => setDraft({ ...draft, ...patch })}
        />

        <footer className="filter-dialog-footer">
          <label className="filter-context">
            <input
              type="checkbox"
              data-testid="filter-context"
              checked={draft.context}
              onChange={() => setDraft(toggleContext(draft))}
            />
            Add to context
          </label>
          <div className="filter-footer-actions">
            <button
              type="button"
              onClick={() => {
                onCancel?.();
                onClose();
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="filter-ok"
              data-testid="filter-ok"
              onClick={() => {
                updateFilter(filterIndex, draft);
                onClose();
              }}
            >
              OK
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default FilterDialog;
