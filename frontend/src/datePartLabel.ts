// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { DatePart } from './types';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

/** Parts whose numeric value Tableau prints as a word or prefix. */
export const LABELLED_PARTS: readonly DatePart[] = [
  'quarter', 'month', 'weekday', 'week', 'isoweek', 'isoquarter', 'hour',
];

/**
 * Header text of a discrete date part like Tableau: Q1..Q4, January..December,
 * Sunday..Saturday (1 = Sunday), Week 11, 12 AM..11 PM. Unknown parts, null
 * values and non-numeric values come back as plain text.
 */
export function datePartLabel(part: DatePart | string | null | undefined, value: unknown): string {
  if (value == null) return 'Null';
  const n = typeof value === 'number' ? value : Number(value);
  if (!part || !Number.isFinite(n) || (typeof value === 'string' && value.trim() === '')) {
    return String(value);
  }
  switch (part) {
    case 'quarter':
    case 'isoquarter':
      return `Q${n}`;
    case 'month':
      return MONTHS[n - 1] ?? String(value);
    case 'weekday':
      return WEEKDAYS[n - 1] ?? String(value);
    case 'week':
    case 'isoweek':
      return `Week ${n}`;
    case 'hour': {
      const h = ((n % 24) + 24) % 24;
      return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
    }
    default:
      return String(value);
  }
}

/** Vega expression turning a numeric date-part tick value into its label. */
export function datePartLabelExpr(part: DatePart | string | null | undefined): string | null {
  switch (part) {
    case 'quarter':
    case 'isoquarter':
      return "'Q' + datum.value";
    case 'month':
      return `[${MONTHS.map((m) => `'${m}'`).join(',')}][datum.value - 1]`;
    case 'weekday':
      return `[${WEEKDAYS.map((d) => `'${d}'`).join(',')}][datum.value - 1]`;
    case 'week':
    case 'isoweek':
      return "'Week ' + datum.value";
    case 'hour':
      return "(datum.value % 12 === 0 ? 12 : datum.value % 12) + (datum.value < 12 ? ' AM' : ' PM')";
    default:
      return null;
  }
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Header text of a discrete EXACT date (a truncated date such as the first of
 * a month) like Tableau: "January 2022", "Q1 2022", "2022", "March 5, 2022".
 * Anything that is not an ISO date comes back as plain text.
 */
export function exactDateLabel(part: DatePart | string | null | undefined, value: unknown): string {
  if (value == null) return 'Null';
  const m = ISO_DATE.exec(String(value));
  if (!m) return String(value);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  switch (part) {
    case 'year':
    case 'isoyear':
      return String(y);
    case 'quarter':
    case 'isoquarter':
      return `Q${Math.floor((mo - 1) / 3) + 1} ${y}`;
    case 'month':
    case 'monthyear':
      return `${MONTHS[mo - 1]} ${y}`;
    default:
      return `${MONTHS[mo - 1]} ${d}, ${y}`;
  }
}

/** Vega expression for the same labels, read from the ISO date string value. */
export function exactDateLabelExpr(part: DatePart | string | null | undefined): string | null {
  const dt = 'toDate(datum.value)';
  switch (part) {
    case 'year':
    case 'isoyear':
      return `utcFormat(${dt}, '%Y')`;
    case 'quarter':
    case 'isoquarter':
      return `'Q' + (floor(utcmonth(${dt}) / 3) + 1) + ' ' + utcyear(${dt})`;
    case 'month':
    case 'monthyear':
      return `utcFormat(${dt}, '%B %Y')`;
    case 'week':
    case 'isoweek':
    case 'day':
      return `utcFormat(${dt}, '%B %-d, %Y')`;
    default:
      return null;
  }
}

const PART_NAMES: Record<string, string> = {
  year: 'Year',
  quarter: 'Quarter',
  month: 'Month',
  week: 'Week Number',
  day: 'Day',
  weekday: 'Weekday',
  hour: 'Hour',
  minute: 'Minute',
  second: 'Second',
  dayofyear: 'Day of Year',
  isoweek: 'ISO Week',
  isoyear: 'ISO Year',
  isoquarter: 'ISO Quarter',
};

/** Legend / card title of a date pill like Tableau: "Year of Order Date" rather than YEAR(Order Date). */
export function datePillTitle(pill: { field: string; date?: { part: string } | null }): string | null {
  const name = pill.date ? PART_NAMES[pill.date.part] : undefined;
  return name ? `${name} of ${pill.field}` : null;
}
