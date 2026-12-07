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

describe('end labels and label halos', () => {
  it('adds end-of-line transforms grouped by colour after existing transforms', () => {
    const existingTransform = {
      calculate: 'datum.value',
      as: 'label',
    };
    const source = {
      layer: [
        {
          mark: 'line',
          encoding: {
            x: { field: 'date', type: 'temporal' },
            y: { field: 'value', type: 'quantitative' },
            color: { field: 'series', type: 'nominal' },
          },
        },
        {
          mark: { type: 'text' },
          transform: [existingTransform],
          encoding: {
            x: { field: 'date', type: 'temporal' },
            y: { field: 'value', type: 'quantitative' },
            color: { field: 'series', type: 'nominal' },
            text: { field: 'value', type: 'quantitative' },
          },
        },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'ends' } }),
    );

    expect(result.layer[1].transform).toEqual([
      existingTransform,
      {
        window: [{ op: 'row_number', as: '__rn' }],
        sort: [{ field: 'date' }],
        groupby: ['series'],
      },
      {
        joinaggregate: [{ op: 'max', field: '__rn', as: '__rnmax' }],
        groupby: ['series'],
      },
      { filter: 'datum.__rn === datum.__rnmax' },
    ]);
    expect(result.layer[0]).not.toHaveProperty('transform');
    expect(source.layer[1].transform).toEqual([existingTransform]);
  });

  it('uses an empty groupby without colour and skips units without an x field', () => {
    const source = {
      spec: {
        layer: [
          {
            mark: 'text',
            encoding: {
              x: { field: 'amount', type: 'quantitative' },
              text: { field: 'amount', type: 'quantitative' },
            },
          },
          {
            mark: 'text',
            encoding: {
              y: { field: 'amount', type: 'quantitative' },
              text: { field: 'amount', type: 'quantitative' },
            },
          },
        ],
      },
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'ends' } }),
    );

    expect(result.spec.layer[0].transform).toEqual([
      {
        window: [{ op: 'row_number', as: '__rn' }],
        sort: [{ field: 'amount' }],
        groupby: [],
      },
      {
        joinaggregate: [{ op: 'max', field: '__rn', as: '__rnmax' }],
        groupby: [],
      },
      { filter: 'datum.__rn === datum.__rnmax' },
    ]);
    expect(result.spec.layer[1]).not.toHaveProperty('transform');
    expect(source.spec.layer[0]).not.toHaveProperty('transform');
  });

  it('applies a white rounded halo to text marks only', () => {
    const source = {
      layer: [
        {
          mark: {
            type: 'text',
            fontSize: 11,
            stroke: '#000000',
            strokeWidth: 1,
          },
          encoding: {
            x: { field: 'date', type: 'temporal' },
            text: { field: 'value', type: 'quantitative' },
          },
        },
        {
          mark: 'circle',
          encoding: {
            x: { field: 'date', type: 'temporal' },
            y: { field: 'value', type: 'quantitative' },
          },
        },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({
        labelOptions: {
          halo: true,
          font: { color: '#222222', bold: true },
        },
      }),
    );

    expect(result.layer[0].mark).toEqual({
      type: 'text',
      fontSize: 11,
      stroke: '#ffffff',
      strokeWidth: 3,
      strokeOpacity: 1,
      strokeJoin: 'round',
      paintOrder: 'stroke',
      color: '#222222',
      fill: '#222222',
      fontWeight: 'bold',
    });
    expect(result.layer[1].mark).toBe('circle');
    expect(source.layer[0].mark).toEqual({
      type: 'text',
      fontSize: 11,
      stroke: '#000000',
      strokeWidth: 1,
    });
  });

  it('leaves transforms and halo properties unchanged when not requested', () => {
    const source = {
      mark: {
        type: 'text',
        stroke: '#123456',
        strokeWidth: 2,
        strokeOpacity: 0.5,
      },
      encoding: {
        x: { field: 'date', type: 'temporal' },
        color: { field: 'series', type: 'nominal' },
        text: { field: 'value', type: 'quantitative' },
      },
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { which: 'all', halo: false } }),
    );

    expect(result).toEqual(source);
    expect(result).not.toBe(source);
    expect(result).not.toHaveProperty('transform');
  });
});
