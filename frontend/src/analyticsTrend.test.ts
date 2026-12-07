// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  FORECAST_ITEM,
  TREND_ITEMS,
  addTrendLine,
  canForecast,
  forecastBlockedReason,
  canTrend,
  defaultForecast,
  isForecastKey,
  isTrendKey,
  removeTrendLine,
  setForecast,
  updateTrendLine,
} from './analyticsTrend';
import { emptySheet } from './types';
import type { Pill, SheetSpec, TrendLineSpec } from './types';

function measure(field = 'Sales', discrete = false): Pill {
  return {
    field,
    agg: 'SUM',
    discrete,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function datePill(discrete = false): Pill {
  return {
    field: 'Order Date',
    agg: 'NONE',
    discrete,
    date: { part: 'year', mode: 'trunc' },
    tableCalc: null,
    alias: null,
  };
}

function dimension(): Pill {
  return {
    field: 'Category',
    agg: 'NONE',
    discrete: true,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function sheetWith(columns: Pill[] = [], rows: Pill[] = []): SheetSpec {
  return {
    ...emptySheet('ds'),
    columns,
    rows,
  };
}

describe('analytics trend and forecast model', () => {
  it('offers every trend model and recognizes analytics menu keys', () => {
    expect(TREND_ITEMS).toEqual([
      { key: 'trend-linear', label: 'Linear', model: 'linear' },
      { key: 'trend-log', label: 'Logarithmic', model: 'log' },
      { key: 'trend-exp', label: 'Exponential', model: 'exp' },
      { key: 'trend-poly', label: 'Polynomial', model: 'poly' },
      { key: 'trend-power', label: 'Power', model: 'power' },
    ]);
    expect(FORECAST_ITEM).toEqual({ key: 'forecast', label: 'Forecast' });

    for (const item of TREND_ITEMS) {
      expect(isTrendKey(item.key)).toBe(true);
    }
    expect(isTrendKey('forecast')).toBe(false);
    expect(isTrendKey('trend-unknown')).toBe(false);
    expect(isForecastKey('forecast')).toBe(true);
    expect(isForecastKey('trend-linear')).toBe(false);
  });

  it('adds a linear trend with defaults without mutating the sheet', () => {
    const sheet = emptySheet('ds');
    const field = measure();
    const result = addTrendLine(sheet, 'linear', field);

    expect(result).not.toBe(sheet);
    expect(sheet.trendLines).toBeUndefined();
    expect(result.trendLines).toEqual([
      {
        id: 't1',
        model: 'linear',
        field,
        degree: undefined,
        confidence: true,
        perColor: false,
        showEquation: false,
      },
    ]);
    expect(addTrendLine(sheet, 'log').trendLines?.[0].field).toBeNull();
  });

  it('uses polynomial degree two and allocates the first unused id', () => {
    const linear = addTrendLine(emptySheet('ds'), 'linear');
    const polynomial = addTrendLine(linear, 'poly');

    expect(polynomial.trendLines?.map((line) => line.id)).toEqual([
      't1',
      't2',
    ]);
    expect(polynomial.trendLines?.[0].degree).toBeUndefined();
    expect(polynomial.trendLines?.[1].degree).toBe(2);

    const withGap: SheetSpec = {
      ...emptySheet('ds'),
      trendLines: [
        { id: 't1', model: 'linear' },
        { id: 't3', model: 'log' },
      ],
    };
    const filled = addTrendLine(withGap, 'power');

    expect(filled.trendLines?.map((line) => line.id)).toEqual([
      't1',
      't3',
      't2',
    ]);
    expect(withGap.trendLines).toHaveLength(2);
  });

  it('updates only the matching trend line immutably', () => {
    const original = addTrendLine(emptySheet('ds'), 'poly', measure());
    const replacement: TrendLineSpec = {
      ...original.trendLines![0],
      degree: 4,
      confidence: false,
      perColor: true,
      showEquation: true,
    };
    const updated = updateTrendLine(original, replacement);

    expect(updated).not.toBe(original);
    expect(updated.trendLines).toEqual([replacement]);
    expect(original.trendLines?.[0]).toMatchObject({
      degree: 2,
      confidence: true,
      perColor: false,
      showEquation: false,
    });

    const missing = updateTrendLine(original, {
      ...replacement,
      id: 'missing',
    });
    expect(missing.trendLines).toEqual(original.trendLines);
  });

  it('removes a trend line by id and leaves the input unchanged', () => {
    const first = addTrendLine(emptySheet('ds'), 'linear');
    const second = addTrendLine(first, 'exp');
    const removed = removeTrendLine(second, 't1');

    expect(removed.trendLines?.map((line) => line.id)).toEqual(['t2']);
    expect(second.trendLines?.map((line) => line.id)).toEqual(['t1', 't2']);
    expect(removeTrendLine(second, 'unknown').trendLines).toEqual(
      second.trendLines,
    );
  });

  it('provides fresh forecast defaults and sets or clears the forecast', () => {
    const defaults = defaultForecast();

    expect(defaults).toEqual({
      periods: 0,
      model: 'auto',
      confidence: 95,
      ignoreLast: 0,
      perColor: false,
    });
    expect(defaultForecast()).not.toBe(defaults);

    const sheet = emptySheet('ds');
    const forecast = { ...defaults, periods: 12, ignoreLast: 1 };
    const withForecast = setForecast(sheet, forecast);
    const cleared = setForecast(withForecast, null);

    expect(withForecast.forecast).toEqual(forecast);
    expect(sheet.forecast).toBeUndefined();
    expect(cleared.forecast).toBeNull();
    expect(withForecast.forecast).toEqual(forecast);
  });

  it('allows trends only with continuous pills on both shelves', () => {
    expect(canTrend(sheetWith())).toBe(false);
    expect(canTrend(sheetWith([datePill()], []))).toBe(false);
    expect(canTrend(sheetWith([datePill()], [measure()]))).toBe(true);
    expect(
      canTrend(sheetWith([measure('Profit')], [measure('Sales')])),
    ).toBe(true);
    expect(canTrend(sheetWith([datePill(true)], [measure()]))).toBe(false);
    expect(canTrend(sheetWith([dimension()], [measure()]))).toBe(false);
    expect(canTrend(sheetWith([measure('Profit', true)], [measure()]))).toBe(
      false,
    );
  });

  it('allows forecasts with a date opposite a continuous measure', () => {
    expect(canForecast(sheetWith([datePill()], [measure()]))).toBe(true);
    expect(canForecast(sheetWith([datePill(true)], [measure()]))).toBe(true);
    expect(canForecast(sheetWith([measure()], [datePill()]))).toBe(true);
    expect(canForecast(sheetWith([measure()], [datePill(true)]))).toBe(true);

    expect(canForecast(sheetWith([datePill()], [measure('Sales', true)]))).toBe(
      false,
    );
    expect(canForecast(sheetWith([datePill()], [dimension()]))).toBe(false);
    expect(
      canForecast(sheetWith([measure('Profit')], [measure('Sales')])),
    ).toBe(false);
    expect(canForecast(sheetWith([datePill()], []))).toBe(false);
  });
});

describe('forecast blocked reason', () => {
  it('names the reason for an unsupported date part and has none for a good axis', () => {
    const iso = { ...datePill(), date: { part: 'isoweek', mode: 'trunc' } } as Pill;
    expect(forecastBlockedReason(sheetWith([iso], [measure()]))).toContain('not ISO');
    const monthYear = { ...datePill(), date: { part: 'monthyear', mode: 'trunc' } } as Pill;
    expect(forecastBlockedReason(sheetWith([monthYear], [measure()]))).toBeNull();
    expect(forecastBlockedReason(sheetWith([datePill()], [measure()]))).toBeNull();
    expect(forecastBlockedReason(sheetWith([], []))).toContain('continuous date');
  });
});
