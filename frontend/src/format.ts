// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { formatTableauNumber } from './tableauFormat';

type FormatOptions = {
  number?: 'auto' | 'number' | 'currency' | 'percent' | 'scientific';
  decimals?: number;
  prefix?: string;
  suffix?: string;
  tableau?: string;
};

const clamp = (n: number) => Math.max(0, Math.min(1, n));

function mix(a: string, b: string, t: number): string {
  const x = Number.parseInt(a.slice(1), 16);
  const y = Number.parseInt(b.slice(1), 16);
  const k = clamp(t);
  const channel = (shift: number) => {
    const from = (x >> shift) & 255;
    const to = (y >> shift) & 255;
    return Math.round(from + (to - from) * k)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

export function formatValue(v: unknown, fmt: FormatOptions = {}): string {
  if (
    typeof fmt.tableau === 'string' &&
    fmt.tableau.length > 0 &&
    (typeof v === 'number' || v === null)
  ) {
    return formatTableauNumber(v, fmt.tableau);
  }
  if (v === null || v === undefined) return 'Null';
  if (typeof v === 'string') return v;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return 'Invalid Date';
    return v.toISOString().replace(/T00:00:00\.000Z$/, '');
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return String(v);

  const kind = fmt.number ?? 'auto';
  const prefix = fmt.prefix ?? '';
  const suffix = fmt.suffix ?? '';
  const requested = fmt.decimals;
  const decimals =
    requested !== undefined && Number.isFinite(requested)
      ? Math.max(0, Math.min(20, Math.trunc(requested)))
      : undefined;

  if (kind === 'scientific') {
    return `${prefix}${v.toExponential(decimals ?? 2)}${suffix}`;
  }

  const value = kind === 'percent' ? v * 100 : v;
  let text = new Intl.NumberFormat('en-US', {
    useGrouping: true,
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits:
      decimals ?? (Number.isInteger(value) ? 0 : 2),
  }).format(value);

  if (kind === 'currency') {
    text = text.startsWith('-') ? `-$${text.slice(1)}` : `$${text}`;
  }
  if (kind === 'percent') text += '%';
  return `${prefix}${text}${suffix}`;
}

export function compactNumber(v: number): string {
  if (!Number.isFinite(v)) return String(v);

  const units = ['K', 'M', 'B', 'T'];
  let n = v;
  let unit = -1;
  while (Math.abs(n) >= 1000 && unit < units.length - 1) {
    n /= 1000;
    unit += 1;
  }
  if (unit < 0) return String(v);

  // Promote values such as 999,999 to 1M rather than 1000K.
  if (unit < units.length - 1 && Math.abs(n) >= 999.95) {
    n /= 1000;
    unit += 1;
  }
  return `${Number(n.toFixed(1))}${units[unit]}`;
}

export function colorScale(
  values: number[],
  kind: 'sequential' | 'diverging',
): (v: number) => string {
  let min = Infinity;
  let max = -Infinity;
  let extent = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
    extent = Math.max(extent, Math.abs(value));
  }

  if (kind === 'diverging') {
    return (value: number) => {
      if (extent === 0 || Number.isNaN(value)) return '#f5f5f5';
      const t = clamp(value / (2 * extent) + 0.5);
      return t < 0.5
        ? mix('#c0392b', '#f5f5f5', t * 2)
        : mix('#f5f5f5', '#1d6fa5', (t - 0.5) * 2);
    };
  }

  if (min === Infinity) return () => '#eef3fb';
  return (value: number) => {
    if (Number.isNaN(value)) return '#eef3fb';
    const t = max === min ? 0.5 : clamp((value - min) / (max - min));
    return mix('#eef3fb', '#1d4e89', t);
  };
}
