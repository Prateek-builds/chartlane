// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { FormatSpec } from './types';
import { formatTableauNumber } from './tableauFormat';

const ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?$/;

const DATE_TOKEN_PATTERN =
  /AM\/PM|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|nn|ss/g;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const SHORT_WEEKDAY_NAMES = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

export function isDateLike(value: unknown): boolean {
  return (
    value instanceof Date ||
    (typeof value === 'string' && ISO_DATE_PATTERN.test(value))
  );
}

export function formatWithSpec(
  value: unknown,
  spec: FormatSpec | undefined | null = undefined,
): string {
  const options: FormatSpec = spec ?? {};

  if (
    typeof options.tableau === 'string' &&
    options.tableau.length > 0 &&
    (typeof value === 'number' || value === null)
  ) {
    return formatTableauNumber(value, options.tableau);
  }

  if (value === null || value === undefined) {
    return options.null ?? 'Null';
  }

  if (value instanceof Date) {
    const parts = datePartsFromDate(value);
    return parts === null
      ? String(value)
      : formatDateParts(parts, options.date);
  }

  if (typeof value === 'string') {
    const dateRequested =
      options.number === 'date' || options.date !== undefined;

    if (dateRequested && isDateLike(value)) {
      const parts = datePartsFromIsoString(value);
      return parts === null
        ? value
        : formatDateParts(parts, options.date);
    }

    return value;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return String(value);
  }

  return formatNumber(value, options);
}

function formatNumber(value: number, options: FormatSpec): string {
  const kind = options.number ?? 'number';
  const percent = kind === 'percent';
  const currency = kind === 'currency';
  const scientific = kind === 'scientific';

  const unit =
    options.units === 'K' ||
    options.units === 'M' ||
    options.units === 'B'
      ? options.units
      : '';

  let scaled = value;
  if (unit === 'K') scaled /= 1e3;
  if (unit === 'M') scaled /= 1e6;
  if (unit === 'B') scaled /= 1e9;
  if (percent) scaled *= 100;

  if (!Number.isFinite(scaled)) {
    return String(scaled);
  }

  const requestedDecimals = normalizeDecimals(options.decimals);
  const decimals =
    requestedDecimals ??
    (scientific
      ? 2
      : percent
        ? 0
        : currency
          ? 0
          : Number.isInteger(scaled)
            ? 0
            : 2);

  const negative = scaled < 0;
  const magnitude = Math.abs(scaled);
  let body = scientific
    ? magnitude.toExponential(decimals)
    : formatFixedNumber(magnitude, decimals);

  if (unit) body += unit;
  if (percent) body += '%';

  if (negative) {
    body =
      options.negative === 'parens' ? `(${body})` : `-${body}`;
  }

  const prefix = options.prefix ?? (currency ? '$' : '');
  const suffix = options.suffix ?? '';
  return `${prefix}${body}${suffix}`;
}

function normalizeDecimals(
  value: number | null | undefined,
): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.min(20, Math.trunc(value)));
}

function formatFixedNumber(value: number, decimals: number): string {
  return new Intl.NumberFormat('en-US', {
    useGrouping: true,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

function datePartsFromDate(value: Date): DateParts | null {
  if (Number.isNaN(value.getTime())) return null;

  return {
    year: value.getFullYear(),
    month: value.getMonth() + 1,
    day: value.getDate(),
    hour: value.getHours(),
    minute: value.getMinutes(),
    second: value.getSeconds(),
    weekday: value.getDay(),
  };
}

function datePartsFromIsoString(value: string): DateParts | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  // Use UTC only to calculate the weekday; the displayed components remain
  // exactly those supplied by the ISO string, independent of the local zone.
  const weekdayDate = new Date(0);
  weekdayDate.setUTCFullYear(year, month - 1, day);
  weekdayDate.setUTCHours(0, 0, 0, 0);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: weekdayDate.getUTCDay(),
  };
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11
    ? 30
    : 31;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function formatDateParts(
  parts: DateParts,
  pattern: string | null | undefined,
): string {
  const format =
    typeof pattern === 'string' && pattern.length > 0
      ? pattern
      : 'yyyy-mm-dd';
  const useTwelveHourClock = format.includes('AM/PM');

  return format.replace(DATE_TOKEN_PATTERN, (token) => {
    switch (token) {
      case 'yyyy':
        return String(parts.year).padStart(4, '0');
      case 'yy':
        return pad2(parts.year % 100);
      case 'mmmm':
        return MONTH_NAMES[parts.month - 1] ?? '';
      case 'mmm':
        return SHORT_MONTH_NAMES[parts.month - 1] ?? '';
      case 'mm':
        return pad2(parts.month);
      case 'm':
        return String(parts.month);
      case 'dddd':
        return WEEKDAY_NAMES[parts.weekday] ?? '';
      case 'ddd':
        return SHORT_WEEKDAY_NAMES[parts.weekday] ?? '';
      case 'dd':
        return pad2(parts.day);
      case 'd':
        return String(parts.day);
      case 'hh': {
        const hour = useTwelveHourClock
          ? parts.hour % 12 || 12
          : parts.hour;
        return pad2(hour);
      }
      case 'nn':
        return pad2(parts.minute);
      case 'ss':
        return pad2(parts.second);
      case 'AM/PM':
        return parts.hour < 12 ? 'AM' : 'PM';
      default:
        return token;
    }
  });
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
