// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { pillLabel } from '../types';
import type {
  Field,
  Filter,
  Pill,
  RelativeDateFilter,
  ScalarValue,
} from '../types';

const DOMAIN = Symbol('categorical-domain');
type DomainValues = ScalarValue[] & { [DOMAIN]?: readonly string[] };

const numberFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 12,
});

// The sheet schema has no domain property. Non-enumerable metadata keeps the
// domain available for "n of m" summaries without changing serialized filters.
function valuesWithDomain(
  selected: string[],
  domain?: readonly string[],
): ScalarValue[] {
  const values: DomainValues = [...selected];
  if (domain) {
    Object.defineProperty(values, DOMAIN, { value: [...domain] });
  }
  return values;
}

function strings(values?: ScalarValue[] | null): string[] {
  return (values ?? []).filter((value) => value !== null).map(String);
}

function formatBound(value: number | string): string {
  return typeof value === 'number' ? numberFormat.format(value) : value;
}

export function displayFieldName(field: string): string {
  return field.startsWith(':') ? field.slice(1) : field;
}

export function defaultFilterFor(
  pill: Pill,
  field: Field,
  values?: string[],
  range?: [number | string, number | string],
): Filter {
  const base = { field: pill, context: false, show: true };
  const isDate = field.type === 'date' || field.type === 'datetime';

  if (isDate && !range) {
    return {
      ...base,
      kind: 'relative_date',
      relative: {
        unit: 'day',
        last: 7,
        anchor: 'today',
        includeCurrent: true,
      },
    };
  }

  if (range || field.role === 'measure') {
    return {
      ...base,
      kind: 'range',
      min: range?.[0] ?? null,
      max: range?.[1] ?? null,
    };
  }

  return {
    ...base,
    kind: 'categorical',
    values: valuesWithDomain(values ?? [], values),
    exclude: false,
  };
}

export function describeFilter(f: Filter): string {
  const name = f.field.alias || displayFieldName(f.field.field);

  if (f.kind === 'categorical') {
    const raw = f.values ?? [];
    const selected = new Set(strings(raw));
    const domain = (raw as DomainValues)[DOMAIN];

    if (domain?.length) {
      const count = domain.filter((value) =>
        f.exclude ? !selected.has(value) : selected.has(value),
      ).length;
      return `${name}: ${count} of ${domain.length}`;
    }

    if (f.exclude) {
      return selected.size
        ? `${name}: excluding ${[...selected].join(', ')}`
        : `${name}: All`;
    }
    return selected.size ? `${name}: ${selected.size} selected` : `${name}: All`;
  }

  if (f.kind === 'range') {
    const { min, max } = f;
    if (min != null && max != null) {
      return `${name}: ${formatBound(min)} – ${formatBound(max)}`;
    }
    if (min != null) return `${name}: ≥ ${formatBound(min)}`;
    if (max != null) return `${name}: ≤ ${formatBound(max)}`;
    return `${name}: All`;
  }

  if (f.kind === 'relative_date') {
    const relative = f.relative;
    if (!relative) return `${name}: Relative date`;
    const unit =
      relative.last === 1 ? relative.unit : `${relative.unit}s`;
    const suffix = relative.includeCurrent ? '' : ' (excluding current)';
    return `${name}: last ${relative.last} ${unit}${suffix}`;
  }

  if (f.kind === 'top') {
    if (!f.top) return 'Top';
    const direction = f.top.direction === 'bottom' ? 'Bottom' : 'Top';
    return `${direction} ${f.top.n} by ${pillLabel(f.top.by)}`;
  }

  return `${name}: ${f.condition || 'Condition'}`;
}

export function toggleValue(f: Filter, v: string, all: string[]): Filter {
  const domain = [...new Set(all)];
  if (!domain.includes(v)) domain.push(v);

  const current = new Set(strings(f.values));
  const included = f.exclude
    ? new Set(domain.filter((value) => !current.has(value)))
    : new Set(current);
  const wasAll = domain.every((value) => included.has(value));

  if (included.has(v)) included.delete(v);
  else included.add(v);

  // Deselecting from (All) uses a compact exclusion list, like Exclude in
  // Tableau. Removing the final exclusion returns to an explicit include list.
  let exclude = Boolean(f.exclude);
  if (!exclude && wasAll && !included.has(v)) exclude = true;
  if (exclude && domain.every((value) => included.has(value))) exclude = false;

  const next = exclude
    ? domain.filter((value) => !included.has(value))
    : domain.filter((value) => included.has(value));

  return {
    ...f,
    kind: 'categorical',
    values: valuesWithDomain(next, domain),
    exclude,
  };
}

export function setRange(
  f: Filter,
  min: number | string | null,
  max: number | string | null,
): Filter {
  return { ...f, kind: 'range', min, max };
}

export function setRelative(
  f: Filter,
  relative: Pick<RelativeDateFilter, 'unit' | 'last' | 'includeCurrent'>,
): Filter {
  return {
    ...f,
    kind: 'relative_date',
    relative: { ...relative, anchor: 'today' },
  };
}

export function setTop(
  f: Filter,
  n: number,
  by: Pill,
  direction: 'top' | 'bottom',
): Filter {
  return { ...f, kind: 'top', top: { n, by, direction } };
}

export function toggleContext(f: Filter): Filter {
  return { ...f, context: !f.context };
}

export function cardFilterFromSelection(
  selection: Record<string, string[]>,
): Filter[] {
  const filters: Filter[] = [];

  for (const [field, values] of Object.entries(selection)) {
    if (!values.length) continue;
    filters.push({
      field: {
        field,
        agg: 'NONE',
        discrete: true,
        date: null,
        tableCalc: null,
        alias: null,
      },
      kind: 'categorical',
      context: false,
      values: [...values],
      exclude: false,
      show: true,
    });
  }

  return filters;
}
