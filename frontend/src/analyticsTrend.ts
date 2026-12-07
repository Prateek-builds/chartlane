// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ForecastSpec, Pill, SheetSpec, TrendLineSpec } from './types';

export const TREND_ITEMS: Array<{
  key: string;
  label: string;
  model: TrendLineSpec['model'];
}> = [
  { key: 'trend-linear', label: 'Linear', model: 'linear' },
  { key: 'trend-log', label: 'Logarithmic', model: 'log' },
  { key: 'trend-exp', label: 'Exponential', model: 'exp' },
  { key: 'trend-poly', label: 'Polynomial', model: 'poly' },
  { key: 'trend-power', label: 'Power', model: 'power' },
];

export const FORECAST_ITEM = { key: 'forecast', label: 'Forecast' };

export function isTrendKey(key: string): boolean {
  return TREND_ITEMS.some((item) => item.key === key);
}

export function isForecastKey(key: string): boolean {
  return key === FORECAST_ITEM.key;
}

function nextTrendLineId(lines: TrendLineSpec[]): string {
  const usedIds = new Set(lines.map((line) => line.id));
  let index = 1;

  while (usedIds.has(`t${index}`)) {
    index += 1;
  }

  return `t${index}`;
}

export function addTrendLine(
  sheet: SheetSpec,
  model: TrendLineSpec['model'],
  field?: Pill | null,
): SheetSpec {
  const existingLines = sheet.trendLines ?? [];
  const trendLine: TrendLineSpec = {
    id: nextTrendLineId(existingLines),
    model,
    field: field ?? null,
    degree: model === 'poly' ? 2 : undefined,
    confidence: true,
    perColor: false,
    showEquation: false,
  };

  return {
    ...sheet,
    trendLines: [...existingLines, trendLine],
  };
}

export function updateTrendLine(
  sheet: SheetSpec,
  spec: TrendLineSpec,
): SheetSpec {
  return {
    ...sheet,
    trendLines: (sheet.trendLines ?? []).map((line) =>
      line.id === spec.id ? spec : line,
    ),
  };
}

export function removeTrendLine(sheet: SheetSpec, id: string): SheetSpec {
  return {
    ...sheet,
    trendLines: (sheet.trendLines ?? []).filter((line) => line.id !== id),
  };
}

export function setForecast(
  sheet: SheetSpec,
  forecast: ForecastSpec | null,
): SheetSpec {
  return {
    ...sheet,
    forecast,
  };
}

export function defaultForecast(): ForecastSpec {
  return {
    periods: 0,
    model: 'auto',
    confidence: 95,
    ignoreLast: 0,
    perColor: false,
  };
}

function isContinuousMeasure(pill: Pill): boolean {
  return (
    !pill.discrete &&
    pill.date == null &&
    Boolean(pill.agg) &&
    pill.agg !== 'NONE'
  );
}

function isContinuousDate(pill: Pill): boolean {
  return !pill.discrete && pill.date != null;
}

function isContinuousTrendPill(pill: Pill): boolean {
  return isContinuousMeasure(pill) || isContinuousDate(pill);
}

function isDatePill(pill: Pill): boolean {
  return pill.date != null;
}

export function canTrend(sheet: SheetSpec): boolean {
  // A trend needs a continuous axis on each shelf, which also guarantees
  // that at least two continuous pills are present overall.
  return (
    sheet.rows.some(isContinuousTrendPill) &&
    sheet.columns.some(isContinuousTrendPill)
  );
}

const FORECAST_PARTS = ['year', 'quarter', 'month', 'week', 'day', 'monthyear', 'monthdayyear'];

function isForecastDate(pill: Pill): boolean {
  return pill.date != null && FORECAST_PARTS.includes(pill.date.part);
}

/** Why a forecast cannot be added to this sheet, or null when it can. */
export function forecastBlockedReason(sheet: SheetSpec): string | null {
  const rowMeasure = sheet.rows.some(isContinuousMeasure);
  const columnMeasure = sheet.columns.some(isContinuousMeasure);
  const rowDate = sheet.rows.some(isForecastDate);
  const columnDate = sheet.columns.some(isForecastDate);
  if ((columnDate && rowMeasure) || (rowDate && columnMeasure)) return null;
  if ([...sheet.rows, ...sheet.columns].some(isDatePill)) {
    return 'Needs a date by Year, Quarter, Month, Week, Day, Month / Year or Month / Day / Year (not ISO or other parts) and a measure';
  }
  return 'Needs a continuous date on one axis and a measure on the other';
}

export function canForecast(sheet: SheetSpec): boolean {
  return forecastBlockedReason(sheet) === null;
}
