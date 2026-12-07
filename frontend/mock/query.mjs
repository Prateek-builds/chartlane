// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { ROWS } from './data.mjs';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pillAgg = pill => String(pill.agg || 'SUM').toUpperCase();
const isDimension = pill => !pill.agg || String(pill.agg).toUpperCase() === 'NONE';
const pillName = pill => pill.alias ||
  (isDimension(pill) ? pill.field : `${pillAgg(pill)}(${pill.field})`);

function dateValue(raw, spec) {
  if (raw == null) return null;
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;

  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const pad = value => String(value).padStart(2, '0');

  if (spec.mode === 'trunc') {
    if (spec.part === 'year') return `${year}-01-01`;
    if (spec.part === 'month') return `${year}-${pad(month + 1)}-01`;
    if (spec.part === 'quarter') return `${year}-${pad(Math.floor(month / 3) * 3 + 1)}-01`;
    if (spec.part === 'day') return `${year}-${pad(month + 1)}-${pad(day)}`;
  } else {
    if (spec.part === 'year') return String(year);
    if (spec.part === 'month') return MONTHS[month];
    if (spec.part === 'quarter') return `Q${Math.floor(month / 3) + 1}`;
    if (spec.part === 'day') return String(day);
  }
  return String(raw);
}

function readValue(row, pill) {
  const value = row[pill.field];
  return pill.date ? dateValue(value, pill.date) : value;
}

function aggregate(rows, pill) {
  const aggregation = pillAgg(pill);
  const raw = rows
    .map(row => row[pill.field])
    .filter(value => value !== null && value !== undefined);

  if (aggregation === 'COUNT') return raw.length;
  if (aggregation === 'COUNTD') {
    return new Set(raw.map(value => `${typeof value}:${String(value)}`)).size;
  }
  if (aggregation === 'NONE') return raw[0] ?? null;

  const values = raw
    .filter(value => value !== '')
    .map(Number)
    .filter(Number.isFinite);
  if (!values.length) return null;

  if (aggregation === 'SUM') return values.reduce((sum, value) => sum + value, 0);
  if (aggregation === 'AVG') {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }
  if (aggregation === 'MIN') return Math.min(...values);
  if (aggregation === 'MAX') return Math.max(...values);
  if (aggregation === 'MEDIAN') {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return values.length % 2
      ? values[middle]
      : (values[middle - 1] + values[middle]) / 2;
  }
  return null;
}

function dimensionType(pill) {
  if (pill.date) return 'string';
  const values = ROWS.map(row => row[pill.field]).filter(value => value != null);
  if (values.some(value => typeof value === 'number' && !Number.isInteger(value))) return 'real';
  if (values.some(value => typeof value === 'number')) return 'integer';
  if (values.some(value => typeof value === 'boolean')) return 'boolean';
  if (values[0] instanceof Date) return 'datetime';
  return 'string';
}

function makeColumn(pill, shelf, key) {
  const role = isDimension(pill) ? 'dimension' : 'measure';
  const aggregation = pillAgg(pill);
  return {
    key,
    name: pillName(pill),
    field: pill.field,
    shelf,
    type: role === 'measure'
      ? (aggregation === 'COUNT' || aggregation === 'COUNTD' ? 'integer' : 'real')
      : dimensionType(pill),
    role,
    discrete: pill.discrete ?? (role === 'dimension'),
    agg: role === 'dimension' ? 'NONE' : aggregation,
  };
}

function groupsFor(rows, pills) {
  if (!pills.length) return [{ values: [], rows }];
  const groups = new Map();
  for (const row of rows) {
    const values = pills.map(pill => readValue(row, pill));
    const key = JSON.stringify(values);
    if (!groups.has(key)) groups.set(key, { values, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

function compare(a, b) {
  if (a == null || b == null) return null;
  const dateLike = value => value instanceof Date ||
    (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value));

  if (dateLike(a) && dateLike(b)) {
    a = a instanceof Date ? a.getTime() : Date.parse(a);
    b = b instanceof Date ? b.getTime() : Date.parse(b);
  } else if (typeof a === 'number' || typeof b === 'number') {
    a = Number(a);
    b = Number(b);
  }
  if (typeof a === 'number' && (!Number.isFinite(a) || !Number.isFinite(b))) return null;
  return a < b ? -1 : a > b ? 1 : 0;
}

function applyTop(rows, filter) {
  const top = filter.top || {};
  const limit = Math.max(0, Math.floor(Number(top.n) || 0));
  if (!limit) return [];

  const by = top.by || { field: filter.field.field, agg: 'COUNT' };
  const ranked = groupsFor(rows, [filter.field]).map((group, index) => ({
    group,
    index,
    value: aggregate(group.rows, by),
  }));

  ranked.sort((a, b) => {
    if (a.value == null || b.value == null) {
      if (a.value == null && b.value == null) return a.index - b.index;
      return a.value == null ? 1 : -1;
    }
    const comparison = compare(a.value, b.value) || 0;
    return (top.direction === 'bottom' ? comparison : -comparison) || a.index - b.index;
  });

  const keep = new Set(
    ranked.slice(0, limit).map(item => JSON.stringify(item.group.values)),
  );
  return rows.filter(row =>
    keep.has(JSON.stringify([readValue(row, filter.field)])),
  );
}

function filterRows(filters) {
  let rows = ROWS.slice();
  for (const filter of filters) {
    if (!filter || !filter.field) continue;

    if (filter.kind === 'categorical') {
      const values = filter.values || [];
      rows = rows.filter(row => {
        const value = readValue(row, filter.field);
        const matched = values.some(candidate =>
          candidate === value ||
          (candidate != null && value != null && String(candidate) === String(value)),
        );
        return filter.exclude ? !matched : matched;
      });
    } else if (filter.kind === 'range') {
      rows = rows.filter(row => {
        const value = readValue(row, filter.field);
        const lower = filter.min == null ? null : compare(value, filter.min);
        const upper = filter.max == null ? null : compare(value, filter.max);
        return (filter.min == null || (lower !== null && lower >= 0)) &&
          (filter.max == null || (upper !== null && upper <= 0));
      });
    } else if (filter.kind === 'top') {
      rows = applyTop(rows, filter);
    }
  }
  return rows;
}

function collectPills(sheet) {
  const collected = [];
  const add = (value, shelf) => {
    if (!value) return;
    for (const pill of Array.isArray(value) ? value : [value]) {
      if (pill) collected.push({ pill, shelf });
    }
  };

  add(sheet.rows, 'rows');
  add(sheet.columns, 'columns');
  const marks = sheet.marks || {};
  for (const shelf of ['color', 'size', 'shape', 'label', 'detail', 'tooltip']) {
    add(marks[shelf], shelf);
  }
  return collected;
}

function groupValues(group, entries) {
  let dimension = 0;
  return entries.map(({ pill }) =>
    isDimension(pill) ? group.values[dimension++] : aggregate(group.rows, pill),
  );
}

function totalValues(rows, entries) {
  return entries.map(({ pill }) =>
    isDimension(pill) ? null : aggregate(rows, pill),
  );
}

export function runQuery(sheet = {}) {
  const collected = collectPills(sheet);
  const measureNamesPill = collected.find(({ pill }) => pill.field === ':Measure Names');
  const measureValuesPill = collected.find(({ pill }) => pill.field === ':Measure Values');
  const longForm = Boolean(measureNamesPill && measureValuesPill);
  const entries = collected.filter(({ pill }) =>
    pill.field !== ':Measure Names' && pill.field !== ':Measure Values',
  );
  const measures = Array.isArray(sheet.measureValues)
    ? sheet.measureValues.filter(Boolean)
    : [];
  const data = filterRows(sheet.filters || []);

  const columns = entries.map(({ pill, shelf }, index) =>
    makeColumn(pill, shelf, `c${index}`),
  );
  if (longForm) {
    columns.push({
      key: `c${columns.length}`,
      name: 'Measure Names',
      field: ':Measure Names',
      shelf: measureNamesPill.shelf,
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    });
    columns.push({
      key: `c${columns.length}`,
      name: 'Measure Values',
      field: ':Measure Values',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'NONE',
    });
  }

  const dimensions = entries.filter(({ pill }) => isDimension(pill)).map(({ pill }) => pill);
  const groups = groupsFor(data, dimensions);
  const rows = [];

  if (longForm) {
    for (const group of groups) {
      for (const measure of measures) {
        rows.push([
          ...groupValues(group, entries),
          pillName(measure),
          aggregate(group.rows, measure),
        ]);
      }
    }
  } else if (entries.length) {
    for (const group of groups) rows.push(groupValues(group, entries));
  }

  let grand = [];
  const totals = sheet.totals || {};
  if ((totals.grandRow || totals.grandColumn) && columns.length) {
    if (longForm) {
      grand = measures.map(measure => [
        ...totalValues(data, entries),
        pillName(measure),
        aggregate(data, measure),
      ]);
    } else {
      grand = [totalValues(data, entries)];
    }
  }

  return {
    columns,
    rows,
    measureNames: longForm ? measures.map(pillName) : [],
    totals: { grand, sub: [] },
    sql: 'SELECT ...',
    ms: 0,
    warnings: [],
  };
}
