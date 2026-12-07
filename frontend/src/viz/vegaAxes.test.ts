// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type {
  ComputedReferenceLine,
  SheetSpec,
} from '../types';
import {
  applyAxisSettings,
  applyReferenceLines,
} from './vegaAxes';

type Spec = Record<string, any>;

function makeSheet(axes?: SheetSpec['axes']): SheetSpec {
  const sheet = emptySheet('ds');
  if (axes) sheet.axes = axes;
  return sheet;
}

function unitSpec(): Spec {
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    data: {
      values: [
        { category: 'A', sales: 10 },
        { category: 'B', sales: 20 },
      ],
    },
    width: 400,
    height: 300,
    mark: 'bar',
    encoding: {
      x: {
        field: 'category',
        type: 'nominal',
        title: 'Category',
      },
      y: {
        field: 'sales',
        type: 'quantitative',
        title: 'Sales',
        axis: { title: 'Sales' },
      },
    },
  };
}

function scatterSpec(): Spec {
  return {
    data: { values: [{ profit: 12, sales: 30 }] },
    mark: 'point',
    encoding: {
      x: {
        field: 'profit',
        type: 'quantitative',
        title: 'Profit',
      },
      y: {
        field: 'sales',
        type: 'quantitative',
        title: 'Sales',
      },
    },
  };
}

function computedLine(
  overrides: Partial<ComputedReferenceLine> = {},
): ComputedReferenceLine {
  return {
    id: 'reference',
    axis: 'rows',
    kind: 'line',
    scope: 'table',
    values: [{ pane: {}, value: 10 }],
    ...overrides,
  };
}

describe('vega axis settings and reference lines', () => {
  it('applies a fixed measure domain without mutating the input', () => {
    const input = unitSpec();
    const output = applyAxisSettings(
      input,
      makeSheet({
        Sales: { range: 'fixed', min: 0, max: 100 },
      }),
    );

    expect(output).not.toBe(input);
    expect(output.encoding.y.scale.domain).toEqual([0, 100]);
    expect(output.encoding.y.axis.title).toBe('Sales');
    expect(input.encoding.y.scale).toBeUndefined();
  });

  it('uses domainMin and domainMax for one-sided fixed ranges', () => {
    const output = applyAxisSettings(
      scatterSpec(),
      makeSheet({
        rows: { range: 'fixed', min: 5, max: null },
        columns: { range: 'fixed', min: null, max: 50 },
      }),
    );

    expect(output.encoding.y.scale.domainMin).toBe(5);
    expect(output.encoding.y.scale.domain).toBeUndefined();
    expect(output.encoding.y.scale.domainMax).toBeUndefined();
    expect(output.encoding.x.scale.domainMax).toBe(50);
    expect(output.encoding.x.scale.domain).toBeUndefined();
    expect(output.encoding.x.scale.domainMin).toBeUndefined();
  });

  it('reverses shelf axes in every concatenated unit', () => {
    const input = {
      hconcat: [unitSpec(), unitSpec()],
    };
    const output = applyAxisSettings(
      input,
      makeSheet({ columns: { reversed: true } }),
    );

    expect(output.hconcat[0].encoding.x.scale.reverse).toBe(true);
    expect(output.hconcat[1].encoding.x.scale.reverse).toBe(true);
    expect(input.hconcat[0].encoding.x.scale).toBeUndefined();
  });

  it('applies log scales and non-empty custom axis titles', () => {
    const output = applyAxisSettings(
      unitSpec(),
      makeSheet({
        Sales: { scale: 'log', title: 'Revenue' },
      }),
    );

    expect(output.encoding.y.scale).toMatchObject({
      type: 'log',
      zero: false,
    });
    expect(output.encoding.y.axis.title).toBe('Revenue');
  });

  it('hides headers, grid lines, and ticks while ignoring zeroLine', () => {
    const output = applyAxisSettings(
      unitSpec(),
      makeSheet({
        rows: {
          title: 'This title is hidden',
          showHeader: false,
          gridLines: false,
          tickMarks: 'none',
          zeroLine: true,
        },
      }),
    );

    expect(output.encoding.y.axis).toMatchObject({
      labels: false,
      ticks: false,
      title: null,
      grid: false,
    });
    expect(output.layer).toBeUndefined();
  });

  it('shares resolved domains across synchronized automatic dual axes', () => {
    const input = {
      layer: [
        {
          mark: 'line',
          encoding: {
            y: {
              field: 'sales',
              type: 'quantitative',
              title: 'Sales',
            },
          },
        },
        {
          mark: 'line',
          encoding: {
            y: {
              field: 'profit',
              type: 'quantitative',
              title: 'Profit',
            },
          },
        },
      ],
      resolve: { scale: { y: 'independent' } },
    };

    const output = applyAxisSettings(
      input,
      makeSheet({
        Sales: { range: 'auto', synchronize: true },
        Profit: { range: 'auto', synchronize: true },
      }),
      {
        Sales: { min: 0, max: 100 },
        Profit: { min: 0, max: 100 },
      },
    );

    expect(output.layer[0].encoding.y.scale.domain).toEqual([0, 100]);
    expect(output.layer[1].encoding.y.scale.domain).toEqual([0, 100]);
    expect(output.resolve.scale.y).toBe('independent');
  });

  it('adds a dashed rule and a right-aligned label while sharing data', () => {
    const input = unitSpec();
    input.transform = [{ filter: 'datum.sales > 0' }];

    const output = applyReferenceLines(
      input,
      [
        computedLine({
          id: 'target',
          values: [{ pane: {}, value: 42 }],
          label: 'Target',
        }),
      ],
      makeSheet(),
    );

    expect(output.mark).toBeUndefined();
    expect(output.data).toEqual(input.data);
    expect(output.transform).toEqual(input.transform);
    expect(output.layer).toHaveLength(4);
    expect(output.layer[0].mark).toBe('bar');
    expect(output.layer[0].data).toBeUndefined();
    expect(output.layer[0].transform).toBeUndefined();
    expect(output.layer[1]).toMatchObject({
      mark: {
        type: 'rule',
        strokeDash: [4, 4],
        color: '#666',
      },
      encoding: {
        y: { datum: 42, type: 'quantitative' },
      },
    });
    expect(output.layer[2].mark).toMatchObject({ type: 'text', stroke: '#ffffff' });
    expect(output.layer[3].mark).toMatchObject({
      type: 'text',
      align: 'right',
      dy: -4,
    });
    expect(output.layer[2].encoding).toMatchObject({
      x: { value: 'width' },
      y: { datum: 42, type: 'quantitative' },
      text: { value: 'Target' },
    });
    expect(input.mark).toBe('bar');
    expect(input.layer).toBeUndefined();
  });

  it('adds a translucent band on a quantitative x axis', () => {
    const output = applyReferenceLines(
      scatterSpec(),
      [
        computedLine({
          id: 'band',
          axis: 'columns',
          kind: 'band',
          scope: 'pane',
          values: [{ pane: {}, from: 10, to: 20 }],
        }),
      ],
      makeSheet(),
    );

    expect(output.layer).toHaveLength(2);
    expect(output.layer[1]).toMatchObject({
      mark: {
        type: 'rect',
        opacity: 0.12,
        color: '#4e79a7',
      },
      encoding: {
        x: { datum: 10, type: 'quantitative' },
        x2: { datum: 20 },
      },
    });
  });

  it('adds distribution percentile rules and their extent band', () => {
    const output = applyReferenceLines(
      unitSpec(),
      [
        computedLine({
          id: 'distribution',
          kind: 'distribution',
          scope: 'cell',
          values: [
            {
              pane: {},
              values: [
                { percentile: 25, value: 10 },
                { percentile: 50, value: 20 },
                { percentile: 75, value: 30 },
                { percentile: 100, value: null },
              ],
            },
          ],
        }),
      ],
      makeSheet(),
    );

    const rules = output.layer.filter(
      (layer: Spec) => layer.mark?.type === 'rule',
    );
    const band = output.layer.find(
      (layer: Spec) => layer.mark?.type === 'rect',
    );

    expect(rules).toHaveLength(3);
    expect(
      rules.map((layer: Spec) => layer.encoding.y.datum),
    ).toEqual([10, 20, 30]);
    expect(band.mark).toMatchObject({
      type: 'rect',
      opacity: 0.08,
      color: '#4e79a7',
    });
    expect(band.encoding.y.datum).toBe(10);
    expect(band.encoding.y2.datum).toBe(30);
  });

  it('formats value labels with workbook formats and a compact fallback', () => {
    const sheet = makeSheet();
    sheet.referenceLines = [
      {
        id: 'formatted',
        axis: 'rows',
        kind: 'line',
        scope: 'table',
        formula: 'constant',
        field: null,
        label: 'value',
        format: { prefix: '$', units: 'M', decimals: 2 },
      },
    ];

    const formatted = applyReferenceLines(
      unitSpec(),
      [
        computedLine({
          id: 'formatted',
          label: 'value',
          values: [{ pane: {}, value: 1200000 }],
        }),
      ],
      sheet,
    );
    expect(formatted.layer[2].encoding.text.value).toBe('$1.20M');

    const compact = applyReferenceLines(
      unitSpec(),
      [
        computedLine({
          id: 'compact',
          label: 'value',
          values: [{ pane: {}, value: 1200000 }],
        }),
      ],
      makeSheet(),
    );
    expect(compact.layer[2].encoding.text.value).toBe('1.2M');
  });

  it('builds computation labels from the reference-line definition', () => {
    const sheet = makeSheet();
    sheet.referenceLines = [
      {
        id: 'average',
        axis: 'rows',
        kind: 'line',
        scope: 'table',
        formula: 'AVERAGE',
        field: { field: 'Sales', agg: 'SUM', discrete: false },
        label: 'computation',
        format: { decimals: 0 },
      },
    ];

    const output = applyReferenceLines(
      unitSpec(),
      [
        computedLine({
          id: 'average',
          label: 'computation',
          values: [{ pane: {}, value: 42 }],
        }),
      ],
      sheet,
    );

    expect(output.layer[2].encoding.text.value).toBe(
      'Average: 42',
    );
  });

  it('skips errored and empty lines and deduplicates entry values', () => {
    const output = applyReferenceLines(
      unitSpec(),
      [
        computedLine({
          id: 'broken',
          error: 'could not compute',
          label: 'Broken',
          values: [{ pane: {}, value: 100 }],
        }),
        computedLine({ id: 'empty', values: [] }),
        computedLine({
          id: 'goal',
          label: 'Goal',
          values: [
            { pane: {}, value: 7 },
            { pane: {}, value: 7 },
            { pane: {}, value: null },
          ],
        }),
      ],
      makeSheet(),
    );

    expect(output.layer).toHaveLength(4);
    expect(output.layer[1].encoding.y.datum).toBe(7);
    expect(output.layer[3].encoding.text.value).toBe('Goal');
  });

  it('extends an existing faceted layer once and filters mismatched panes', () => {
    const input = {
      data: { values: [{ region: 'East', sales: 10 }] },
      facet: {
        row: { field: 'region', type: 'nominal' },
      },
      spec: {
        layer: [
          {
            mark: 'line',
            encoding: {
              y: {
                field: 'sales',
                type: 'quantitative',
                title: 'Sales',
              },
            },
          },
          {
            mark: 'point',
            encoding: {
              y: {
                field: 'sales',
                type: 'quantitative',
                title: 'Sales',
              },
            },
          },
        ],
      },
    };

    const output = applyReferenceLines(
      input,
      [
        computedLine({
          id: 'goal',
          scope: 'pane',
          label: 'Goal',
          values: [
            { pane: { region: 'East' }, value: 5 },
            { pane: { region: 'West' }, value: 99 },
            { pane: { region: 'East' }, value: 5 },
          ],
        }),
      ],
      makeSheet(),
    );

    expect(output.spec.layer).toHaveLength(5);
    expect(output.spec.layer[0].layer).toBeUndefined();
    expect(output.spec.layer[1].layer).toBeUndefined();
    expect(output.spec.layer[2].mark.type).toBe('rule');
    expect(output.spec.layer[2].encoding.y.datum).toBe(5);
    expect(output.spec.layer[4].encoding.text.value).toBe('Goal');
    expect(input.spec.layer).toHaveLength(2);
  });

  it('clips string and object marks when fixed domains are applied', () => {
    const input = scatterSpec();
    const output = applyAxisSettings(
      input,
      makeSheet({
        columns: { range: 'fixed', min: 0, max: 40 },
        rows: { range: 'fixed', min: 0, max: 100 },
      }),
    );

    expect(output.mark).toEqual({ type: 'point', clip: true });
    expect(output.encoding.x.scale.domain).toEqual([0, 40]);
    expect(output.encoding.y.scale.domain).toEqual([0, 100]);
    expect(input.mark).toBe('point');

    const objectInput = unitSpec();
    objectInput.mark = { type: 'bar', opacity: 0.5 };
    const objectOutput = applyAxisSettings(
      objectInput,
      makeSheet({ Sales: { range: 'fixed', min: 0, max: 100 } }),
    );

    expect(objectOutput.mark).toEqual({
      type: 'bar',
      opacity: 0.5,
      clip: true,
    });
    expect(objectInput.mark).toEqual({ type: 'bar', opacity: 0.5 });
  });
});
