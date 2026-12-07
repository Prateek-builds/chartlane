// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type {
  ComputedForecast,
  ComputedTrendLine,
  QueryResult,
  SheetSpec,
} from '../types';
import { applyTrendAndForecast } from './vegaTrend';

type Spec = Record<string, any>;

function makeView(): Spec {
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    data: {
      values: [
        { date: '2024-01-01', sales: 10 },
        { date: '2024-02-01', sales: 12 },
      ],
    },
    mark: 'line',
    encoding: {
      x: { field: 'date', type: 'temporal' },
      y: { field: 'sales', type: 'quantitative', aggregate: 'sum' },
    },
  };
}

function makeSheet(): SheetSpec {
  return emptySheet('datasource');
}

function makeResult(
  overrides: Partial<QueryResult> = {},
): QueryResult {
  return {
    columns: [],
    rows: [],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: 'select 1',
    ms: 0,
    warnings: [],
    ...overrides,
  };
}

function makeTrend(
  overrides: Partial<ComputedTrendLine> = {},
): ComputedTrendLine {
  return {
    id: 'trend',
    model: 'linear',
    color: null,
    points: [
      { x: '2024-01-01', y: 10.5 },
      { x: '2024-02-01', y: 12.5 },
    ],
    ...overrides,
  };
}

describe('applyTrendAndForecast', () => {
  it('adds a linear trend line layer', () => {
    const input = makeView();
    const output = applyTrendAndForecast(
      input,
      makeSheet(),
      makeResult({ trendLines: [makeTrend()] }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(2);
    expect(layers[0]).toEqual({
      mark: 'line',
      encoding: input.encoding,
    });
    expect(layers[1]).toEqual({
      data: {
        values: [
          { x: '2024-01-01', y: 10.5 },
          { x: '2024-02-01', y: 12.5 },
        ],
      },
      mark: {
        type: 'line',
        strokeWidth: 2,
        color: '#4e79a7',
      },
      encoding: {
        x: { field: 'x', type: 'temporal' },
        y: { field: 'y', type: 'quantitative' },
      },
    });
  });

  it('fades trail line and area layers below the current layers', () => {
    const trendPoints: ComputedTrendLine['points'] = [
      {
        x: '2024-01-01',
        y: 10.5,
        lower: 8.5,
        upper: 12.5,
      },
      {
        x: '2024-02-01',
        y: 12.5,
        lower: 10.5,
        upper: 14.5,
      },
    ];
    const forecastRows: ComputedForecast['rows'] = [
      {
        x: '2024-03-01',
        value: 14,
        lower: 12,
        upper: 16,
      },
    ];

    const output = applyTrendAndForecast(
      makeView(),
      makeSheet(),
      makeResult({
        trendLines: [
          makeTrend({ id: 'current', points: trendPoints }),
          makeTrend({ id: 'trail', trail: true, points: trendPoints }),
        ],
        forecast: [
          { model: 'additive', rows: forecastRows },
          { model: 'additive', trail: true, rows: forecastRows },
        ],
      }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(9);

    const currentLineOpacity = layers[1].mark.opacity ?? 1;
    expect(layers[3].mark.opacity).toBe(0.35);
    expect(layers[3].mark.opacity).toBeLessThan(currentLineOpacity);

    expect(layers[2].mark.opacity).toBe(0.15);
    expect(layers[4].mark.opacity).toBe(0.05);
    expect(layers[5].mark.opacity).toBe(0.6);
    expect(layers[6].mark.opacity).toBe(0.2);
    expect(layers[7].mark.opacity).toBe(0.25);
    expect(layers[8].mark.opacity).toBe(0.06);
  });

  it('omits equation text for trail trend lines', () => {
    const sheet = makeSheet();
    sheet.trendLines = [
      { id: 'trend', model: 'linear', showEquation: true },
    ];

    const output = applyTrendAndForecast(
      makeView(),
      sheet,
      makeResult({
        trendLines: [
          makeTrend({ trail: true, equation: 'y = 2x + 1' }),
        ],
      }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(2);
    expect(
      layers.some((layer) => layer.mark?.type === 'text'),
    ).toBe(false);
  });

  it('adds a confidence band area layer', () => {
    const output = applyTrendAndForecast(
      makeView(),
      makeSheet(),
      makeResult({
        trendLines: [
          makeTrend({
            color: 'West',
            points: [
              {
                x: '2024-01-01',
                y: 10.5,
                lower: 8.5,
                upper: 12.5,
              },
              {
                x: '2024-02-01',
                y: 12.5,
                lower: 10.5,
                upper: 14.5,
              },
            ],
          }),
        ],
      }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(3);
    expect(layers[1].mark.color).toBe('#595959');
    expect(layers[2]).toEqual({
      data: {
        values: [
          { x: '2024-01-01', lower: 8.5, upper: 12.5 },
          { x: '2024-02-01', lower: 10.5, upper: 14.5 },
        ],
      },
      mark: {
        type: 'area',
        opacity: 0.15,
        color: '#595959',
      },
      encoding: {
        x: { field: 'x', type: 'temporal' },
        y: { field: 'lower', type: 'quantitative' },
        y2: { field: 'upper' },
      },
    });
  });

  it('adds a dashed forecast line and interval area', () => {
    const forecast: ComputedForecast = {
      model: 'additive',
      rows: [
        {
          x: '2024-03-01',
          value: 14,
          lower: 12,
          upper: 16,
        },
        {
          x: '2024-04-01',
          value: 15,
          lower: 13,
          upper: 17,
        },
      ],
    };

    const output = applyTrendAndForecast(
      makeView(),
      makeSheet(),
      makeResult({ forecast: [forecast] }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(3);
    expect(layers[1]).toEqual({
      data: {
        values: [
          { x: '2024-03-01', y: 14 },
          { x: '2024-04-01', y: 15 },
        ],
      },
      mark: {
        type: 'line',
        opacity: 0.6,
        strokeDash: [4, 4],
        color: '#4e79a7',
      },
      encoding: {
        x: { field: 'x', type: 'temporal' },
        y: { field: 'y', type: 'quantitative' },
      },
    });
    expect(layers[2]).toEqual({
      data: {
        values: [
          { x: '2024-03-01', lower: 12, upper: 16 },
          { x: '2024-04-01', lower: 13, upper: 17 },
        ],
      },
      mark: {
        type: 'area',
        opacity: 0.2,
        color: '#4e79a7',
      },
      encoding: {
        x: { field: 'x', type: 'temporal' },
        y: { field: 'lower', type: 'quantitative' },
        y2: { field: 'upper' },
      },
    });
  });

  it('adds a line and interval area for each of two forecasts', () => {
    const forecasts: ComputedForecast[] = [
      {
        model: 'additive',
        color: 'East',
        rows: [
          {
            x: '2024-03-01',
            value: 14,
            lower: 12,
            upper: 16,
          },
          {
            x: '2024-04-01',
            value: 15,
            lower: 13,
            upper: 17,
          },
        ],
      },
      {
        model: 'additive',
        color: 'West',
        rows: [
          {
            x: '2024-03-01',
            value: 20,
            lower: 18,
            upper: 22,
          },
          {
            x: '2024-04-01',
            value: 22,
            lower: 20,
            upper: 24,
          },
        ],
      },
    ];

    const output = applyTrendAndForecast(
      makeView(),
      makeSheet(),
      makeResult({ forecast: forecasts }),
    );

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(5);

    expect(layers[1].data.values).toEqual([
      { x: '2024-03-01', y: 14 },
      { x: '2024-04-01', y: 15 },
    ]);
    expect(layers[2].data.values).toEqual([
      { x: '2024-03-01', lower: 12, upper: 16 },
      { x: '2024-04-01', lower: 13, upper: 17 },
    ]);
    expect(layers[3].data.values).toEqual([
      { x: '2024-03-01', y: 20 },
      { x: '2024-04-01', y: 22 },
    ]);
    expect(layers[4].data.values).toEqual([
      { x: '2024-03-01', lower: 18, upper: 22 },
      { x: '2024-04-01', lower: 20, upper: 24 },
    ]);

    for (const index of [1, 3]) {
      expect(layers[index].mark).toEqual({
        type: 'line',
        opacity: 0.6,
        strokeDash: [4, 4],
        color: '#4e79a7',
      });
    }
    for (const index of [2, 4]) {
      expect(layers[index].mark).toEqual({
        type: 'area',
        opacity: 0.2,
        color: '#4e79a7',
      });
    }
  });

  it('skips trend and forecast error entries', () => {
    const input = makeView();
    const output = applyTrendAndForecast(
      input,
      makeSheet(),
      makeResult({
        trendLines: [
          makeTrend({ id: 'failed', error: 'fit failed' }),
          makeTrend({ id: 'empty', points: [] }),
        ],
        forecast: [
          {
            error: 'not enough observations',
            rows: [
              {
                x: '2024-03-01',
                value: 14,
                lower: 12,
                upper: 16,
              },
            ],
          },
          { rows: [] },
        ],
      }),
    );

    expect(output).toEqual(input);
    expect(output.layer).toBeUndefined();
  });

  it('draws no forecast layers for null or empty forecast arrays', () => {
    const input = makeView();
    const forecasts: Array<ComputedForecast[] | null> = [null, []];

    for (const forecast of forecasts) {
      const output = applyTrendAndForecast(
        input,
        makeSheet(),
        makeResult({ forecast }),
      );

      expect(output).toEqual(input);
      expect(output.layer).toBeUndefined();
      expect(output).not.toBe(input);
    }
  });

  it('leaves concat and facet specs unchanged', () => {
    const inputs: Spec[] = [
      { hconcat: [makeView()] },
      { vconcat: [makeView()] },
      { concat: [makeView()] },
      {
        facet: { field: 'category', type: 'nominal' },
        spec: makeView(),
      },
    ];
    const result = makeResult({ trendLines: [makeTrend()] });

    for (const input of inputs) {
      const output = applyTrendAndForecast(input, makeSheet(), result);
      expect(output).toEqual(input);
      expect(output).not.toBe(input);
    }
  });

  it('does not mutate the input spec', () => {
    const input = makeView();
    const snapshot = JSON.parse(JSON.stringify(input)) as Spec;
    const sheet = makeSheet();
    sheet.trendLines = [
      { id: 'trend', model: 'linear', showEquation: true },
    ];

    const output = applyTrendAndForecast(
      input,
      sheet,
      makeResult({
        trendLines: [makeTrend({ equation: 'y = 2x + 1' })],
      }),
    );

    expect(input).toEqual(snapshot);
    expect(input.layer).toBeUndefined();
    expect(output).not.toBe(input);

    const layers = output.layer as Spec[];
    expect(layers).toHaveLength(3);
    expect(layers[2]).toEqual({
      data: { values: [{ x: '2024-02-01', y: 12.5 }] },
      mark: {
        type: 'text',
        align: 'right',
        dy: -6,
        fontSize: 11,
      },
      encoding: {
        x: { field: 'x', type: 'temporal' },
        y: { field: 'y', type: 'quantitative' },
        text: { value: 'y = 2x + 1' },
      },
    });
  });
});
