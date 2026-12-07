// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import type { DatePart, Filter, Pill, RelativeDateFilter } from '../types';
import { datePartLabel } from '../datePartLabel';
import { relativeRange } from './relativeRange';

type Mode = 'relative' | 'range' | 'part' | 'individual';
type RelKind = 'last' | 'this' | 'next' | 'lastn' | 'nextn' | 'todate';
type Unit = RelativeDateFilter['unit'];

const PERIODS: Array<{ unit: Unit; label: string }> = [
  { unit: 'year', label: 'Years' },
  { unit: 'quarter', label: 'Quarters' },
  { unit: 'month', label: 'Months' },
  { unit: 'week', label: 'Weeks' },
  { unit: 'day', label: 'Days' },
];

const PARTS: Array<{ part: DatePart; label: string }> = [
  { part: 'year', label: 'Years' },
  { part: 'quarter', label: 'Quarters' },
  { part: 'month', label: 'Months' },
  { part: 'day', label: 'Days' },
];

/** 2023-01-05 -> 1/5/2023, the way Tableau lists dates. */
export function shownDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : value;
}

function modeOf(filter: Filter): Mode {
  if (filter.kind === 'relative_date') return 'relative';
  if (filter.kind === 'categorical') return filter.field.date?.mode === 'part' ? 'part' : 'individual';
  return 'range';
}

function relKindOf(rel: RelativeDateFilter | null | undefined): RelKind {
  if (!rel) return 'lastn';
  if (rel.toDate) return 'todate';
  if (rel.next && !rel.last) return rel.next === 1 ? 'next' : 'nextn';
  if (rel.last === 1) return rel.includeCurrent ? 'this' : 'last';
  return 'lastn';
}

const REL_LABELS: Array<[RelKind, string]> = [
  ['last', 'Last'],
  ['this', 'This'],
  ['next', 'Next'],
  ['lastn', 'Last N'],
  ['nextn', 'Next N'],
  ['todate', 'To date'],
];

export function DateFilterPanel(props: {
  filter: Filter;
  onChange: (next: Filter) => void;
  fetchValues: (pill: Pill) => Promise<string[]>;
}) {
  const { filter, onChange, fetchValues } = props;
  const mode = modeOf(filter);
  const rel = filter.relative ?? null;
  const [relKind, setRelKind] = useState<RelKind>(relKindOf(rel));
  const [n, setN] = useState(rel?.next && !rel.last ? rel.next : rel && rel.last > 1 ? rel.last : 3);
  const [include, setInclude] = useState(rel?.includeCurrent ?? true);
  const [domain, setDomain] = useState<string[]>([]);
  const [list, setList] = useState<string[]>([]);
  const [search, setSearch] = useState('');

  const rawPill: Pill = useMemo(
    () => ({ ...filter.field, date: null, discrete: true, agg: 'NONE' }),
    [filter.field],
  );

  // The field's dates: Minimum/Maximum come from here.
  useEffect(() => {
    let live = true;
    void fetchValues(rawPill).then((values) => live && setDomain(values.filter((v) => v !== 'null')), () => undefined);
    return () => {
      live = false;
    };
  }, [rawPill, fetchValues]);

  const dMin = domain[0]?.slice(0, 10) ?? '';
  const dMax = domain[domain.length - 1]?.slice(0, 10) ?? '';

  // Prefill the range with the field's MIN and MAX.
  useEffect(() => {
    if (mode === 'range' && dMin && filter.min == null && filter.max == null) {
      onChange({ ...filter, kind: 'range', min: dMin, max: dMax });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, dMin, dMax]);

  // Date part / individual list.
  useEffect(() => {
    if (mode !== 'part' && mode !== 'individual') return;
    let live = true;
    void fetchValues(mode === 'part' ? filter.field : rawPill).then(
      (values) => live && setList(values),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [mode, filter.field, rawPill, fetchValues]);

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    if (next === 'relative') {
      commitRel(relKind, rel?.unit ?? 'month', n, include, rel?.anchor ?? 'today', { ...filter, field: { ...filter.field, date: null } });
    } else if (next === 'range') {
      onChange({ ...filter, kind: 'range', field: { ...filter.field, date: null }, min: dMin || null, max: dMax || null });
    } else if (next === 'part') {
      onChange({ ...filter, kind: 'categorical', values: [], exclude: false, field: { ...filter.field, discrete: true, date: { part: 'year', mode: 'part' } } });
    } else {
      onChange({ ...filter, kind: 'categorical', values: [], exclude: false, field: { ...filter.field, discrete: true, date: null } });
    }
  };

  function commitRel(kind: RelKind, unit: Unit, count: number, inc: boolean, anchor: string, base: Filter = filter) {
    const common = { unit, anchor };
    let relative: Partial<RelativeDateFilter>;
    switch (kind) {
      case 'last': relative = { ...common, last: 1, includeCurrent: false }; break;
      case 'this': relative = { ...common, last: 1, includeCurrent: true }; break;
      case 'next': relative = { ...common, next: 1, includeCurrent: false }; break;
      case 'lastn': relative = { ...common, last: Math.max(1, count), includeCurrent: inc }; break;
      case 'nextn': relative = { ...common, next: Math.max(1, count), includeCurrent: false }; break;
      default: relative = { ...common, last: 1, includeCurrent: true, toDate: true };
    }
    onChange({ ...base, field: { ...base.field, date: null }, kind: 'relative_date', relative: relative as RelativeDateFilter });
  }

  const unit: Unit = rel?.unit ?? 'month';
  const anchor = rel?.anchor ?? 'today';
  const anchorIsToday = anchor === 'today';
  const needsN = relKind === 'lastn' || relKind === 'nextn';
  const preview = rel ? relativeRange(rel) : null;
  const selected = new Set((filter.values ?? []).map(String));
  const label = (v: string) =>
    mode === 'individual' ? shownDate(v) : mode === 'part' ? datePartLabel(filter.field.date?.part, v) : v;
  const shown = list.filter((v) => label(v).toLowerCase().includes(search.toLowerCase()));

  const toggle = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange({ ...filter, kind: 'categorical', values: [...next] });
  };

  return (
    <div className="filter-date" data-testid="date-filter">
      <div className="filter-date-modes" role="radiogroup" aria-label="Date filter type">
        {(
          [
            ['relative', 'Relative date'],
            ['range', 'Range of dates'],
            ['part', 'Date part'],
            ['individual', 'Select individual dates'],
          ] as Array<[Mode, string]>
        ).map(([id, label]) => (
          <label key={id} className="filter-date-mode">
            <input type="radio" name="date-mode" data-testid={`date-mode-${id}`} checked={mode === id} onChange={() => switchMode(id)} />
            {label}
          </label>
        ))}
      </div>

      {mode === 'relative' && (
        <div className="filter-date-relative">
          <label className="filter-date-row">
            Period
            <select data-testid="rel-period" value={unit} onChange={(e) => commitRel(relKind, e.target.value as Unit, n, include, anchor)}>
              {PERIODS.map((p) => (
                <option key={p.unit} value={p.unit}>{p.label}</option>
              ))}
            </select>
          </label>
          <div className="filter-date-kinds" role="radiogroup" aria-label="Relative range">
            {REL_LABELS.map(([id, label]) => (
              <label key={id} className="filter-date-kind">
                <input
                  type="radio"
                  name="rel-kind"
                  data-testid={`rel-${id}`}
                  checked={relKind === id}
                  onChange={() => {
                    setRelKind(id);
                    commitRel(id, unit, n, include, anchor);
                  }}
                />
                {label}
              </label>
            ))}
            <label className="filter-date-row">
              N
              <input
                type="number"
                min={1}
                aria-label="N"
                data-testid="rel-n"
                value={n}
                disabled={!needsN}
                onChange={(e) => {
                  const v = Math.max(1, Math.round(Number(e.target.value) || 1));
                  setN(v);
                  commitRel(relKind, unit, v, include, anchor);
                }}
              />
            </label>
            {relKind === 'lastn' && (
              <label className="filter-date-row">
                <input
                  type="checkbox"
                  aria-label="Include current period"
                  checked={include}
                  onChange={(e) => {
                    setInclude(e.target.checked);
                    commitRel(relKind, unit, n, e.target.checked, anchor);
                  }}
                />
                Include current period
              </label>
            )}
          </div>
          <div className="filter-date-row">
            Anchor date
            <label>
              <input
                type="radio"
                name="anchor"
                checked={anchorIsToday}
                onChange={() => commitRel(relKind, unit, n, include, 'today')}
              />
              Today
            </label>
            <label>
              <input
                type="radio"
                name="anchor"
                checked={!anchorIsToday}
                onChange={() => commitRel(relKind, unit, n, include, dMax || new Date().toISOString().slice(0, 10))}
              />
              <input
                type="date"
                aria-label="Anchor date"
                data-testid="rel-anchor"
                value={anchorIsToday ? '' : anchor.slice(0, 10)}
                onChange={(e) => e.target.value && commitRel(relKind, unit, n, include, e.target.value)}
              />
            </label>
          </div>
          {preview && (
            <div className="filter-date-preview" data-testid="rel-preview">
              {preview.from} – {preview.to}
            </div>
          )}
        </div>
      )}

      {mode === 'range' && (
        <div className="filter-date-range">
          <label>
            Minimum
            <input
              type="date"
              aria-label="Minimum"
              value={filter.min == null ? '' : String(filter.min).slice(0, 10)}
              onChange={(e) => onChange({ ...filter, kind: 'range', min: e.target.value || null })}
            />
          </label>
          <label>
            Maximum
            <input
              type="date"
              aria-label="Maximum"
              value={filter.max == null ? '' : String(filter.max).slice(0, 10)}
              onChange={(e) => onChange({ ...filter, kind: 'range', max: e.target.value || null })}
            />
          </label>
          {dMin && <div className="filter-status">Data: {dMin} – {dMax}</div>}
        </div>
      )}

      {(mode === 'part' || mode === 'individual') && (
        <div className="filter-date-list">
          {mode === 'part' && (
            <label className="filter-date-row">
              Date part
              <select
                value={filter.field.date?.part ?? 'year'}
                onChange={(e) =>
                  onChange({ ...filter, values: [], field: { ...filter.field, date: { part: e.target.value as DatePart, mode: 'part' } } })
                }
              >
                {PARTS.map((p) => (
                  <option key={p.part} value={p.part}>{p.label}</option>
                ))}
              </select>
            </label>
          )}
          <input aria-label="Search values" placeholder="Search values" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="filter-values">
            {shown.map((value) => (
              <label className="filter-value" key={value}>
                <input type="checkbox" data-testid={`filter-value-${value}`} checked={selected.has(value)} onChange={() => toggle(value)} />
                <span>{label(value)}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
