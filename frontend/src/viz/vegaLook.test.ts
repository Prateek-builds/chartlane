// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { QueryResult, SheetSpec } from '../types';
import { applyLookFixes } from './vegaLook';

type Spec = Record<string, any>;

function emptyResult(): QueryResult {
  return {
    columns: [],
    rows: [],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function colorResult(values: string[]): QueryResult {
  const result = emptyResult();
  result.columns = [
    {
      key: 'Segment',
      name: 'Segment',
      field: 'Segment',
      shelf: 'color',
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
  ];
  result.rows = values.map((value) => [value]);
  return result;
}

function colorSheet(): SheetSpec {
  const sheet = emptySheet('Retail');
  sheet.marks.color = {
    field: 'Segment',
    agg: 'NONE',
    discrete: true,
  };
  return sheet;
}

function colorSpec(): Spec {
  return {
    mark: 'bar',
    encoding: {
      x: { field: 'Category', type: 'nominal' },
      y: { field: 'Sales', type: 'quantitative' },
      color: {
        field: 'Segment',
        type: 'nominal',
        legend: { title: 'Segment' },
      },
    },
  };
}

describe('applyLookFixes', () => {
  it('raises domainMax above the data max for a bar with a text layer', () => {
    const spec: Spec = {
      data: {
        values: [
          { Category: 'A', Sales: 80 },
          { Category: 'B', Sales: 200 },
          { Category: 'C', Sales: '400' },
          { Category: 'D', Sales: null },
        ],
      },
      layer: [
        {
          mark: 'bar',
          encoding: {
            x: { field: 'Category', type: 'nominal' },
            y: { field: 'Sales', type: 'quantitative' },
          },
        },
        {
          mark: { type: 'text' },
          encoding: {
            x: { field: 'Category', type: 'nominal' },
            y: { field: 'Sales', type: 'quantitative' },
            text: { field: 'Sales', type: 'quantitative' },
          },
        },
      ],
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());
    const barScale = output.layer[0].encoding.y.scale;
    const textScale = output.layer[1].encoding.y.scale;

    expect(barScale.domainMax).toBeGreaterThan(200);
    expect(barScale.domainMax).toBeCloseTo(230);
    expect(barScale.zero).toBe(true);
    expect(barScale.nice).toBe(true);
    expect(textScale.domainMax).toBe(barScale.domainMax);
    expect(textScale.zero).toBe(true);
    expect(textScale.nice).toBe(true);

    expect(spec.layer[0].encoding.y.scale).toBeUndefined();
    expect(spec.layer[1].encoding.y.scale).toBeUndefined();
  });

  it('does not add headroom without a sibling text layer', () => {
    const spec: Spec = {
      data: { values: [{ Sales: 200 }] },
      layer: [
        {
          mark: 'bar',
          encoding: {
            y: { field: 'Sales', type: 'quantitative' },
          },
        },
      ],
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output).toEqual(spec);
    expect(output).not.toBe(spec);
    expect(output.layer[0].encoding.y.scale).toBeUndefined();
  });

  it('leaves a fixed axis domain alone', () => {
    const spec: Spec = {
      data: { values: [{ Sales: 200 }] },
      layer: [
        {
          mark: { type: 'bar' },
          encoding: {
            y: {
              field: 'Sales',
              type: 'quantitative',
              scale: { domain: [0, 500] },
            },
          },
        },
        {
          mark: 'text',
          encoding: {
            y: { field: 'Sales', type: 'quantitative' },
            text: { field: 'Sales', type: 'quantitative' },
          },
        },
      ],
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output).toEqual(spec);
    expect(output.layer[0].encoding.y.scale).toEqual({ domain: [0, 500] });
    expect(output.layer[1].encoding.y.scale).toBeUndefined();
  });

  it('hides a colour legend when the colour column has one distinct value', () => {
    const spec = colorSpec();
    const output = applyLookFixes(
      spec,
      colorSheet(),
      colorResult(['Consumer', 'Consumer']),
    );

    expect(output.encoding.color.legend).toBeNull();
    expect(output.encoding.color.field).toBe('Segment');
    expect(spec.encoding.color.legend).toEqual({ title: 'Segment' });
  });

  it('keeps a colour legend when the colour column has multiple values', () => {
    const spec = colorSpec();
    const output = applyLookFixes(
      spec,
      colorSheet(),
      colorResult(['Consumer', 'Corporate']),
    );

    expect(output.encoding.color.legend).toEqual({ title: 'Segment' });
    expect(output.encoding.color.legend).not.toBeNull();
    expect(output).toEqual(spec);
  });

  it('hides legends when rows and Colour use the same dimension with different keys', () => {
    const sheet = emptySheet('Retail');
    sheet.marks.color = {
      field: 'Category',
      agg: 'NONE',
      discrete: true,
    };

    const result = emptyResult();
    result.columns = [
      {
        key: 'c1',
        name: 'Category',
        field: 'Category',
        shelf: 'rows',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
      {
        key: 'c2',
        name: 'Category',
        field: 'Category',
        shelf: 'color',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
    ];
    result.rows = [
      ['Furniture', 'Furniture'],
      ['Office Supplies', 'Office Supplies'],
    ];

    const spec: Spec = {
      layer: [
        {
          mark: 'bar',
          encoding: {
            x: { field: 'c1', type: 'nominal' },
            color: {
              field: 'c2',
              type: 'nominal',
              legend: { title: 'Category' },
            },
          },
        },
        {
          mark: { type: 'bar' },
          encoding: {
            x: { field: 'c1', type: 'nominal' },
            color: {
              field: 'c2',
              type: 'nominal',
              legend: { title: 'Category' },
            },
          },
        },
      ],
    };

    const output = applyLookFixes(spec, sheet, result);

    expect(output.layer[0].encoding.color.legend).toBeNull();
    expect(output.layer[1].encoding.color.legend).toBeNull();
    expect(output.layer[0].encoding.color.field).toBe('c2');
    expect(spec.layer[0].encoding.color.legend).toEqual({
      title: 'Category',
    });
    expect(spec.layer[1].encoding.color.legend).toEqual({
      title: 'Category',
    });
  });

  it('hides the legend when Colour reuses a rows column without a colour column', () => {
    const sheet = emptySheet('Retail');
    sheet.columns = [
      {
        field: 'Orders',
        agg: 'SUM',
        discrete: false,
      },
    ];
    sheet.rows = [
      {
        field: 'Ship Mode',
        agg: 'NONE',
        discrete: true,
      },
    ];
    sheet.marks.color = {
      field: 'Ship Mode',
      agg: 'NONE',
      discrete: true,
    };

    const result = emptyResult();
    result.columns = [
      {
        key: 'c0',
        name: 'Orders',
        field: 'Orders',
        shelf: 'columns',
        type: 'integer',
        role: 'measure',
        discrete: false,
        agg: 'SUM',
      },
      {
        key: 'c1',
        name: 'Ship Mode',
        field: 'Ship Mode',
        shelf: 'rows',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
      {
        key: 'c2',
        name: 'Percent of Orders',
        field: 'Orders',
        shelf: 'label',
        type: 'real',
        role: 'measure',
        discrete: false,
        agg: 'SUM',
      },
    ];
    result.rows = [
      [10, 'Standard Class', 0.4],
      [6, 'Second Class', 0.24],
      [5, 'First Class', 0.2],
      [4, 'Same Day', 0.16],
    ];

    const spec: Spec = {
      mark: 'bar',
      encoding: {
        x: { field: 'c0', type: 'quantitative' },
        y: { field: 'c1', type: 'nominal' },
        color: {
          field: 'c1',
          type: 'nominal',
          legend: { title: 'Ship Mode' },
        },
      },
    };

    const output = applyLookFixes(spec, sheet, result);

    expect(result.columns.some((column) => column.shelf === 'color')).toBe(false);
    expect(output.encoding.color.legend).toBeNull();
    expect(output.encoding.color.field).toBe('c1');
    expect(spec.encoding.color.legend).toEqual({ title: 'Ship Mode' });
  });

  it('uses dark grey for text labels that inherit a field colour', () => {
    const spec: Spec = {
      layer: [
        {
          mark: 'bar',
          encoding: {
            color: { field: 'c2', type: 'nominal' },
          },
        },
        {
          mark: { type: 'text' },
          encoding: {
            text: { field: 'Sales', type: 'quantitative' },
            color: { field: 'c2', type: 'nominal' },
          },
        },
      ],
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output.layer[1].encoding.color).toEqual({ value: '#333333' });
    expect(output.layer[0].encoding.color).toEqual({
      field: 'c2',
      type: 'nominal',
    });
    expect(spec.layer[1].encoding.color).toEqual({
      field: 'c2',
      type: 'nominal',
    });
  });

  it('keeps a value colour on text labels', () => {
    const spec: Spec = {
      mark: 'text',
      encoding: {
        text: { field: 'Sales', type: 'quantitative' },
        color: { value: '#ffffff' },
      },
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output.encoding.color).toEqual({ value: '#ffffff' });
    expect(output).toEqual(spec);
  });

  it('keeps a field colour on text labels when matchColor is enabled', () => {
    const sheet = emptySheet('Retail');
    sheet.marks.labelOptions = { matchColor: true };
    const spec: Spec = {
      mark: { type: 'text' },
      encoding: {
        text: { field: 'Sales', type: 'quantitative' },
        color: { field: 'c2', type: 'nominal' },
      },
    };

    const output = applyLookFixes(spec, sheet, emptyResult());

    expect(output.encoding.color).toEqual({
      field: 'c2',
      type: 'nominal',
    });
    expect(output.encoding.color.value).toBeUndefined();
    expect(spec.encoding.color).toEqual({
      field: 'c2',
      type: 'nominal',
    });
  });

  it('limits nominal y-axis labels and leaves x axes untouched', () => {
    const spec: Spec = {
      mark: 'bar',
      encoding: {
        x: { field: 'Region', type: 'nominal' },
        y: { field: 'Category', type: 'nominal' },
      },
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output.encoding.y.axis).toEqual({
      labelLimit: 180,
      labelOverlap: false,
    });
    expect(output.encoding.x).toEqual({ field: 'Region', type: 'nominal' });
    expect(output.encoding.x.axis).toBeUndefined();
    expect(spec.encoding.y.axis).toBeUndefined();
  });

  it('keeps an explicit discrete y-axis labelLimit', () => {
    const spec: Spec = {
      mark: 'bar',
      encoding: {
        y: {
          field: 'Category',
          type: 'ordinal',
          axis: {
            title: 'Category',
            labelLimit: 90,
            labelOverlap: true,
          },
        },
      },
    };

    const output = applyLookFixes(spec, emptySheet('Retail'), emptyResult());

    expect(output.encoding.y.axis).toEqual({
      title: 'Category',
      labelLimit: 90,
      labelOverlap: false,
    });
    expect(spec.encoding.y.axis).toEqual({
      title: 'Category',
      labelLimit: 90,
      labelOverlap: true,
    });
  });
});
