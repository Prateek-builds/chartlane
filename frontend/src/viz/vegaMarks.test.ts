// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { Marks, QueryColumn, SheetSpec } from '../types';
import {
  applyMarkOptions,
  applyTooltipText,
  tooltipExpression,
} from './vegaMarks';

function sheetWith(marks: Partial<Marks> = {}): SheetSpec {
  const sheet = emptySheet('ds');
  return {
    ...sheet,
    marks: { ...sheet.marks, ...marks },
  };
}

const columns: QueryColumn[] = [
  {
    key: 'c_region',
    name: 'Region',
    field: 'Region',
    shelf: 'columns',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
  },
  {
    key: 'c_sales',
    name: 'SUM(Sales)',
    field: 'Sales',
    shelf: 'rows',
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  },
];

describe('applyMarkOptions', () => {
  it('applies opacity and bar size without mutating the input', () => {
    const source = {
      mark: 'bar',
      encoding: { y: { field: 'v', type: 'quantitative' } },
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ opacity: 0.4, size: null, sizeValue: 0.5 }),
    );

    expect(result).not.toBe(source);
    expect(result.mark).toMatchObject({
      type: 'bar',
      opacity: 0.4,
      size: 22,
    });
    expect(source.mark).toBe('bar');
    expect(source).not.toHaveProperty('mark.opacity');
  });

  it('sizes point-like marks and yields to a size pill', () => {
    const source = {
      layer: [{ mark: 'circle' }, { mark: 'square' }, { mark: 'point' }],
    };
    const result = applyMarkOptions(
      source,
      sheetWith({ size: null, sizeValue: 0.5 }),
    );

    expect(result.layer[0].mark.size).toBe(260);
    expect(result.layer[1].mark.size).toBe(260);
    expect(result.layer[2].mark.size).toBe(260);

    const ignored = applyMarkOptions(
      { mark: 'circle' },
      sheetWith({
        sizeValue: 1,
        size: { field: 'Sales', agg: 'SUM', discrete: false },
      }),
    );
    expect(ignored).toEqual({ mark: 'circle' });
  });

  it('applies line interpolation, width, and markers but no line border', () => {
    const source = { mark: 'line', encoding: {} };
    const result = applyMarkOptions(
      source,
      sheetWith({
        size: null,
        sizeValue: 0.5,
        border: { color: '#ff0000' },
        line: { type: 'step', width: 4, markers: true },
      }),
    );

    expect(result.mark).toMatchObject({
      type: 'line',
      interpolate: 'step-after',
      strokeWidth: 4,
      point: true,
    });
    expect(result.mark.stroke).toBeUndefined();
    expect(source.mark).toBe('line');

    const jump = applyMarkOptions(
      { mark: { type: 'area' } },
      sheetWith({ line: { type: 'jump' } }),
    );
    expect(jump.mark.interpolate).toBe('step');
  });

  it('applies borders and disables an existing quantitative stack', () => {
    const result = applyMarkOptions(
      {
        mark: 'bar',
        encoding: {
          x: { field: 'category', type: 'nominal' },
          y: { field: 'value', type: 'quantitative', stack: 'zero' },
        },
      },
      sheetWith({ border: { color: '#333333' }, stack: 'off' }),
    );

    expect(result.mark).toMatchObject({
      type: 'bar',
      stroke: '#333333',
      strokeWidth: 1,
    });
    expect(result.encoding.y.stack).toBe(false);
  });

  it('enables stacks throughout facets and concat specs and preserves auto', () => {
    const source = {
      facet: { row: { field: 'region', type: 'nominal' } },
      spec: {
        hconcat: [
          {
            mark: 'bar',
            encoding: { y: { field: 'a', type: 'quantitative' } },
          },
          {
            vconcat: [
              {
                mark: 'bar',
                encoding: {
                  x: {
                    field: 'b',
                    aggregate: 'sum',
                    type: 'quantitative',
                  },
                },
              },
            ],
          },
        ],
      },
    };

    const result = applyMarkOptions(source, sheetWith({ stack: 'on' }));
    expect(result.spec.hconcat[0].encoding.y.stack).toBe(true);
    expect(
      result.spec.hconcat[1].vconcat[0].encoding.x.stack,
    ).toBe(true);
    expect(source.spec.hconcat[0]!.encoding!.y).not.toHaveProperty('stack');

    const automatic = {
      mark: 'bar',
      encoding: {
        y: { field: 'a', type: 'quantitative', stack: 'zero' },
      },
    };
    expect(applyMarkOptions(automatic, sheetWith({ stack: 'auto' }))).toEqual(
      automatic,
    );
  });

  it('removes text layers when labels are hidden', () => {
    const source = {
      layer: [
        { mark: 'line', encoding: { y: { field: 'v' } } },
        { mark: { type: 'text' }, encoding: { text: { field: 'v' } } },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { show: false } }),
    );

    expect(result.layer).toHaveLength(1);
    expect(result.layer[0].mark).toBe('line');
    expect(source.layer).toHaveLength(2);
  });

  it('applies text font, alignment, and direction options', () => {
    const result = applyMarkOptions(
      { mark: 'text', encoding: { text: { field: 'v' } } },
      sheetWith({
        labelOptions: {
          font: {
            family: 'Inter',
            size: 13,
            color: '#123456',
            bold: true,
            italic: true,
          },
          align: 'center',
          direction: 'up',
        },
      }),
    );

    expect(result.mark).toMatchObject({
      type: 'text',
      font: 'Inter',
      fontSize: 13,
      color: '#123456',
      fill: '#123456',
      fontWeight: 'bold',
      fontStyle: 'italic',
      align: 'center',
      angle: 270,
    });
  });

  it('copies a sibling color encoding to matching text labels', () => {
    const source = {
      layer: [
        {
          mark: 'line',
          encoding: {
            color: { field: 'region', type: 'nominal' },
          },
        },
        {
          mark: { type: 'text' },
          encoding: { text: { field: 'value', type: 'quantitative' } },
        },
      ],
    };

    const result = applyMarkOptions(
      source,
      sheetWith({ labelOptions: { matchColor: true } }),
    );

    expect(result.layer[1].encoding.color).toEqual(
      source.layer[0].encoding.color,
    );
    expect(source.layer[1].encoding).not.toHaveProperty('color');
  });
});

describe('tooltip templates', () => {
  it('builds expressions from literals and matching name or field tokens', () => {
    expect(
      tooltipExpression('Total <SUM(Sales)> for <Region>', columns),
    ).toBe(
      '"Total " + datum["c_sales"] + " for " + datum["c_region"]',
    );

    expect(tooltipExpression('<Region> <Missing>', columns)).toBe(
      'datum["c_region"] + " <Missing>"',
    );
  });

  it('adds a calculate transform and calculated tooltip to every unit', () => {
    const source = {
      transform: [{ filter: 'datum.value > 0' }],
      layer: [
        { mark: 'bar', encoding: { y: { field: 'c_sales' } } },
        { mark: { type: 'text' }, encoding: { text: { field: 'c_sales' } } },
      ],
    };
    const result = applyTooltipText(
      source,
      sheetWith({ tooltipText: '<Region>: <SUM(Sales)>' }),
      columns,
    );
    const expression = 'datum["c_region"] + ": " + datum["c_sales"]';

    expect(result.transform).toHaveLength(2);
    expect(result.transform[1]).toEqual({
      as: '__tip',
      calculate: expression,
    });
    for (const unit of result.layer) {
      expect(unit.encoding.tooltip).toEqual([
        { field: '__tip', type: 'nominal', title: '' },
      ]);
    }

    expect(source.transform).toHaveLength(1);
    expect(source.layer[0].encoding).not.toHaveProperty('tooltip');
    expect(source.layer[1].encoding).not.toHaveProperty('tooltip');

    const untouched = applyTooltipText(
      source,
      sheetWith({ tooltipText: '' }),
      columns,
    );
    expect(untouched).toEqual(source);
    expect(untouched).not.toBe(source);
  });
});
