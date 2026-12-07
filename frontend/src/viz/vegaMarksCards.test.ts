// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { SheetSpec } from '../types';
import { applyMarksCards } from './vegaMarks';

function sheetWithCards(
  marksCards: NonNullable<SheetSpec['marksCards']>,
): SheetSpec {
  return { ...emptySheet('ds'), marksCards };
}

describe('applyMarksCards', () => {
  it('changes only the titled measure layer and applies line card options', () => {
    const source = {
      layer: [
        {
          mark: 'bar',
          encoding: {
            y: {
              field: 'sales_key',
              title: 'SUM(Sales)',
              type: 'quantitative',
            },
          },
        },
        {
          mark: 'bar',
          encoding: {
            y: {
              field: 'profit_key',
              title: 'SUM(Profit)',
              type: 'quantitative',
            },
          },
        },
      ],
    };

    const result = applyMarksCards(
      source,
      sheetWithCards({
        'SUM(Sales)': {
          type: 'line',
          opacity: 0.45,
          border: { color: '#ff0000' },
          line: { type: 'step', width: 3, markers: true },
        },
      }),
    );

    expect(result.layer[0].mark).toMatchObject({
      type: 'line',
      opacity: 0.45,
      interpolate: 'step-after',
      strokeWidth: 3,
      point: true,
    });
    expect(result.layer[0].mark.stroke).toBeUndefined();
    expect(result.layer[1]).toEqual(source.layer[1]);

    expect(result).not.toBe(source);
    expect(source.layer[0].mark).toBe('bar');
    expect(source.layer[0]).not.toHaveProperty('mark.opacity');
  });

  it('matches an inner field name and reuses sizing and border behavior', () => {
    const source = {
      layer: [
        {
          mark: { type: 'bar', cornerRadius: 2 },
          encoding: {
            x: { field: 'Sales', type: 'quantitative' },
          },
        },
        {
          mark: 'bar',
          encoding: {
            y: {
              field: 'profit_key',
              title: 'SUM(Profit)',
              type: 'quantitative',
            },
          },
        },
      ],
    };

    const result = applyMarksCards(
      source,
      sheetWithCards({
        'SUM(Sales)': {
          type: 'circle',
          opacity: 0.6,
          sizeValue: 0.5,
          border: { color: '#123456' },
        },
        'SUM(Profit)': { type: 'pie' },
      }),
    );

    expect(result.layer[0].mark).toMatchObject({
      type: 'circle',
      cornerRadius: 2,
      opacity: 0.6,
      size: 260,
      stroke: '#123456',
      strokeWidth: 1,
    });
    expect(result.layer[1].mark).toEqual({ type: 'arc' });
    expect(source.layer[0].mark).toEqual({
      type: 'bar',
      cornerRadius: 2,
    });
  });

  it('keeps automatic marks, maps text, and traverses nested layer specs', () => {
    const source = {
      spec: {
        layer: [
          {
            mark: 'area',
            encoding: {
              y: { field: 'sales', title: 'SUM(Sales)' },
            },
          },
          {
            mark: 'bar',
            encoding: {
              x: { field: 'SUM(Profit)', type: 'quantitative' },
            },
          },
          {
            mark: 'square',
            encoding: {
              y: { field: 'other', title: 'SUM(Other)' },
            },
          },
        ],
      },
    };

    const result = applyMarksCards(
      source,
      sheetWithCards({
        'SUM(Sales)': { type: 'automatic', opacity: 0.25 },
        'SUM(Profit)': { type: 'text' },
        'SUM(Missing)': { type: 'line', opacity: 0.9 },
      }),
    );

    expect(result.spec.layer[0].mark).toEqual({
      type: 'area',
      opacity: 0.25,
    });
    expect(result.spec.layer[1].mark).toEqual({ type: 'text' });
    expect(result.spec.layer[2].mark).toBe('square');
    expect(source.spec.layer[0].mark).toBe('area');
    expect(source.spec.layer[1].mark).toBe('bar');
  });
});
