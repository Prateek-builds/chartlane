// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { Marks, SheetSpec } from '../types';
import { applyMarkOptions } from './vegaMarks';

function sheetWith(marks: Partial<Marks> = {}): SheetSpec {
  const sheet = emptySheet('ds');
  return {
    ...sheet,
    marks: { ...sheet.marks, ...marks },
  };
}

describe('min/max labels and pie sizing', () => {
  it('adds facet-free min/max transforms using the vertical measure', () => {
    const existingTransform = {
      calculate: 'datum.total',
      as: 'label',
    };
    const source = {
      layer: [
        {
          mark: 'bar',
          encoding: {
            y: { field: 'total', type: 'quantitative' },
          },
        },
        {
          mark: { type: 'text' },
          transform: [existingTransform],
          encoding: {
            y: { field: 'total', type: 'quantitative' },
            text: { field: 'total', type: 'quantitative' },
          },
        },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'minmax' } }),
    );

    expect(result.layer[1].transform).toEqual([
      existingTransform,
      {
        joinaggregate: [
          { op: 'max', field: 'total', as: '__max' },
          { op: 'min', field: 'total', as: '__min' },
        ],
        groupby: [],
      },
      {
        filter:
          'datum["total"] === datum.__max || datum["total"] === datum.__min',
      },
    ]);
    expect(result.layer[0]).not.toHaveProperty('transform');
    expect(source.layer[1].transform).toEqual([existingTransform]);
  });

  it('uses the horizontal measure in nested text units and skips units without one', () => {
    const source = {
      spec: {
        layer: [
          {
            mark: 'text',
            encoding: {
              x: { field: 'amount', type: 'quantitative' },
              y: { field: 'category', type: 'nominal' },
            },
          },
          {
            mark: 'text',
            encoding: {
              x: { field: 'category', type: 'nominal' },
              text: { field: 'category', type: 'nominal' },
            },
          },
        ],
      },
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'minmax' } }),
    );

    expect(result.spec.layer[0].transform).toEqual([
      {
        joinaggregate: [
          { op: 'max', field: 'amount', as: '__max' },
          { op: 'min', field: 'amount', as: '__min' },
        ],
        groupby: [],
      },
      {
        filter:
          'datum["amount"] === datum.__max || datum["amount"] === datum.__min',
      },
    ]);
    expect(result.spec.layer[1]).not.toHaveProperty('transform');
    expect(source.spec.layer[0]).not.toHaveProperty('transform');
  });

  it('supports top-level text units only when minmax is selected', () => {
    const source = {
      mark: 'text',
      encoding: {
        y: { field: 'total', type: 'quantitative' },
      },
    };

    const allLabels = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'all' } }),
    );
    expect(allLabels).not.toHaveProperty('transform');

    const minMaxLabels = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'minmax' } }),
    );
    expect(minMaxLabels.transform).toHaveLength(2);
    expect(minMaxLabels.transform[0].groupby).toEqual([]);
    expect(source).not.toHaveProperty('transform');
  });

  it('sets pie outer radius while preserving inner radius and the input', () => {
    const source = {
      layer: [
        { mark: { type: 'arc', innerRadius: 16 } },
        { mark: { type: 'arc', innerRadius: 32, outerRadius: 75 } },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ size: null, sizeValue: 0.5 }),
    );

    expect(result.layer[0].mark).toEqual({
      type: 'arc',
      innerRadius: 16,
      outerRadius: 120,
    });
    expect(result.layer[1].mark).toEqual({
      type: 'arc',
      innerRadius: 32,
      outerRadius: 120,
    });
    expect(source.layer[1].mark.outerRadius).toBe(75);

    const minimum = applyMarkOptions(
      { mark: { type: 'arc', innerRadius: 8 } },
      sheetWith({ size: null, sizeValue: 0 }),
    );
    expect(minimum.mark.outerRadius).toBe(40);
    expect(minimum.mark.innerRadius).toBe(8);

    const maximum = applyMarkOptions(
      { mark: 'arc' },
      sheetWith({ size: null, sizeValue: 1 }),
    );
    expect(maximum.mark.outerRadius).toBe(200);
  });
});
