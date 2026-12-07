// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ChangeEvent } from 'react';
import type { Filter } from '../types';
import './DomainRange.css';

const DAY_MS = 86400000;

const DATE_READOUT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
};

type DomainMode = 'numeric' | 'date';

interface DomainInfo {
  mode: DomainMode;
  lo: number;
  hi: number;
  integers: boolean;
}

function getBounds(values: number[]): { lo: number; hi: number } {
  let lo = Infinity;
  let hi = -Infinity;

  for (const value of values) {
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }

  return { lo, hi };
}

function parseDomain(domain: string[]): DomainInfo | null {
  const numbers: number[] = [];
  let numeric = true;

  for (const raw of domain) {
    const text = raw.trim();
    if (text === '') {
      continue;
    }

    const value = Number(text);
    if (!Number.isFinite(value)) {
      numeric = false;
      break;
    }
    numbers.push(value);
  }

  if (numeric && numbers.length > 0) {
    const { lo, hi } = getBounds(numbers);
    return {
      mode: 'numeric',
      lo,
      hi,
      integers: numbers.every((value) => Number.isInteger(value)),
    };
  }

  const timestamps: number[] = [];
  for (const raw of domain) {
    const timestamp = Date.parse(raw);
    if (!Number.isFinite(timestamp)) {
      return null;
    }
    timestamps.push(timestamp);
  }

  if (timestamps.length === 0) {
    return null;
  }

  const { lo, hi } = getBounds(timestamps);
  return { mode: 'date', lo, hi, integers: false };
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function convertBound(
  bound: Filter['min'],
  info: DomainInfo,
  fallback: number,
): number {
  if (
    bound === null ||
    bound === undefined ||
    (typeof bound === 'string' && bound.trim() === '')
  ) {
    return fallback;
  }

  const converted =
    info.mode === 'date'
      ? typeof bound === 'number'
        ? bound
        : Date.parse(bound)
      : Number(bound);

  if (!Number.isFinite(converted)) {
    return fallback;
  }

  return clamp(converted, info.lo, info.hi);
}

function parseSliderValue(raw: string, info: DomainInfo): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return info.lo;
  }

  const value =
    info.mode === 'numeric' && info.integers ? Math.round(parsed) : parsed;
  return clamp(value, info.lo, info.hi);
}

function serializeBound(value: number, info: DomainInfo): number | string {
  if (info.mode === 'date') {
    return new Date(value).toISOString().slice(0, 10);
  }

  return info.integers ? Math.round(value) : Number(value);
}

function formatBound(value: number, info: DomainInfo): string {
  if (info.mode === 'date') {
    return new Date(value).toLocaleDateString(
      undefined,
      DATE_READOUT_OPTIONS,
    );
  }

  return value.toLocaleString();
}

export function DomainRange({
  filter,
  domain,
  update,
}: {
  filter: Filter;
  domain: string[];
  update: (next: Filter) => void;
}) {
  const info = parseDomain(domain);
  if (!info) {
    return null;
  }

  const currentMin = convertBound(filter.min, info, info.lo);
  const currentMax = convertBound(filter.max, info, info.hi);
  const step =
    info.mode === 'date' ? DAY_MS : info.integers ? 1 : 'any';

  const onMinChange = (event: ChangeEvent<HTMLInputElement>) => {
    const requested = parseSliderValue(event.currentTarget.value, info);
    const nextMin = requested;
    const nextMax = requested > currentMax ? requested : currentMax;

    update({
      ...filter,
      min: serializeBound(nextMin, info),
      max: serializeBound(nextMax, info),
    });
  };

  const onMaxChange = (event: ChangeEvent<HTMLInputElement>) => {
    const requested = parseSliderValue(event.currentTarget.value, info);
    const nextMin = requested < currentMin ? requested : currentMin;
    const nextMax = requested;

    update({
      ...filter,
      min: serializeBound(nextMin, info),
      max: serializeBound(nextMax, info),
    });
  };

  const onReset = () => {
    update({ ...filter, min: null, max: null });
  };

  return (
    <div className="fc-domain-range">
      <div className="fc-readout" data-testid="fc-readout">
        <span className="fc-readout-value">
          {formatBound(currentMin, info)}
        </span>
        {' – '}
        <span className="fc-readout-value">
          {formatBound(currentMax, info)}
        </span>
      </div>

      <div className="fc-sliders">
        <input
          className="fc-slider fc-slider-min"
          type="range"
          aria-label="Minimum slider"
          min={info.lo}
          max={info.hi}
          step={step}
          value={currentMin}
          onChange={onMinChange}
        />
        <input
          className="fc-slider fc-slider-max"
          type="range"
          aria-label="Maximum slider"
          min={info.lo}
          max={info.hi}
          step={step}
          value={currentMax}
          onChange={onMaxChange}
        />
      </div>

      <button
        type="button"
        className="fc-reset"
        aria-label="Reset range"
        onClick={onReset}
      >
        All
      </button>
    </div>
  );
}
