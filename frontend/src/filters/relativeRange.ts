// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { RelativeDateFilter } from '../types';

type Unit = RelativeDateFilter['unit'];
const DAY = 86400000;

function parse(text: string): Date {
  const d = /^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(text.slice(0, 10) + 'T00:00:00Z') : new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function startOf(unit: Unit, d: Date): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (unit) {
    case 'year':
      return new Date(Date.UTC(y, 0, 1));
    case 'quarter':
      return new Date(Date.UTC(y, m - (m % 3), 1));
    case 'month':
      return new Date(Date.UTC(y, m, 1));
    case 'week': {
      const back = (d.getUTCDay() + 6) % 7; // Monday start, like DATE_TRUNC('week')
      return new Date(d.getTime() - back * DAY);
    }
    default:
      return d;
  }
}

function add(unit: Unit, n: number, d: Date): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  switch (unit) {
    case 'year':
      return new Date(Date.UTC(y + n, m, day));
    case 'quarter':
      return new Date(Date.UTC(y, m + 3 * n, day));
    case 'month':
      return new Date(Date.UTC(y, m + n, day));
    case 'week':
      return new Date(d.getTime() + 7 * n * DAY);
    default:
      return new Date(d.getTime() + n * DAY);
  }
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** Inclusive date range a relative filter covers (mirrors the compiler in chartlane/compiler/filter_relative.py). */
export function relativeRange(rel: RelativeDateFilter, today = new Date()): { from: string; to: string } {
  const anchorDate = rel.anchor && rel.anchor !== 'today' ? parse(rel.anchor) : parse(iso(today));
  const start = startOf(rel.unit, anchorDate);
  const last = rel.last ?? 0;
  const next = rel.next ?? 0;
  let lower: Date;
  let upper: Date;
  if (rel.toDate) {
    lower = add(rel.unit, -(Math.max(last, 1) - 1), start);
    upper = new Date(anchorDate.getTime() + DAY);
  } else if (next && !last) {
    lower = rel.includeCurrent ? start : add(rel.unit, 1, start);
    upper = add(rel.unit, next + 1, start);
  } else if (rel.includeCurrent) {
    lower = add(rel.unit, -(last - 1), start);
    upper = add(rel.unit, 1 + next, start);
  } else {
    lower = add(rel.unit, -last, start);
    upper = next ? add(rel.unit, 1 + next, start) : start;
  }
  return { from: iso(lower), to: iso(new Date(upper.getTime() - DAY)) };
}
