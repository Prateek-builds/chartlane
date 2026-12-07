// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type {
  ComputedReferenceLine,
  SheetSpec,
} from '../types';
import { applyReferenceLines } from './vegaAxes';

type Spec = Record<string, any>;

const DOMAIN_MIN = 0;
const DOMAIN_MAX = 5_000_000;

function fixedColumnSheet(): SheetSpec {
  const sheet = emptySheet('ds');
  sheet.axes = {
    columns: {
      range: 'fixed',
      min: DOMAIN_MIN,
      max: DOMAIN_MAX,
    },
  };
  return sheet;
}

function unitSpec(): Spec {
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    data: {
      values: [
        { sales: 1_000_000, profit: 100_000 },
        { sales: 4_000_000, profit: 400_000 },
      ],
    },
    width: 400,
    height: 300,
    mark: 'point',
    encoding: {
      x: {
        field: 'sales',
        type: 'quantitative',
        title: 'Sales',
      },
      y: {
        field: 'profit',
        type: 'quantitative',
        title: 'Profit',
      },
    },
  };
}

function computedLine(value: number): ComputedReferenceLine {
  return {
    id: 'target',
    axis: 'columns',
    kind: 'line',
    scope: 'table',
    label: 'Target',
    values: [{ pane: {}, value }],
  };
}

function computedBand(from: number, to: number): ComputedReferenceLine {
  return {
    id: 'band',
    axis: 'columns',
    kind: 'band',
    scope: 'table',
    values: [{ pane: {}, from, to }],
  };
}

describe('reference layers clipped to fixed axis domains', () => {
  it('leaves the unit unchanged when a line value is outside the fixed domain', () => {
    const input = unitSpec();
    const output = applyReferenceLines(
      input,
      [computedLine(15_100_000)],
      fixedColumnSheet(),
    );

    expect(output).not.toBe(input);
    expect(output.width).toBe(input.width);
    expect(output.height).toBe(input.height);
    expect(output.encoding).toEqual(input.encoding);
    expect(output.layer).toBeUndefined();
    expect(output).toEqual(input);
  });

  it('adds clipped rule and text layers for a value inside the domain', () => {
    const output = applyReferenceLines(
      unitSpec(),
      [computedLine(3_000_000)],
      fixedColumnSheet(),
    );

    expect(output.width).toBe(400);
    expect(output.height).toBe(300);
    expect(output.layer).toHaveLength(4);

    // rule, then the white halo text, then the label itself
    const references = output.layer.slice(1) as Spec[];
    expect(references.map((layer) => layer.mark.type)).toEqual([
      'rule',
      'text',
      'text',
    ]);

    for (const layer of references) {
      expect(layer.mark.clip).toBe(true);
    }

    expect(references[0].encoding.x).toEqual({
      datum: 3_000_000,
      type: 'quantitative',
    });
    expect(references[1].encoding.x).toEqual({
      datum: 3_000_000,
      type: 'quantitative',
    });
    expect(references[1].encoding.x.scale).toBeUndefined();
    expect(references[1].encoding.text.value).toBe('Target');
  });

  it('skips a band entirely outside the fixed domain', () => {
    const input = unitSpec();
    const output = applyReferenceLines(
      input,
      [computedBand(6_000_000, 7_000_000)],
      fixedColumnSheet(),
    );

    expect(output).toEqual(input);
    expect(output.layer).toBeUndefined();
  });

  it('clamps a partially visible band and clips its rect mark', () => {
    const output = applyReferenceLines(
      unitSpec(),
      [computedBand(4_000_000, 6_000_000)],
      fixedColumnSheet(),
    );

    expect(output.layer).toHaveLength(2);
    const band = output.layer[1];
    expect(band.mark).toMatchObject({
      type: 'rect',
      clip: true,
    });
    expect(band.encoding).toEqual({
      x: { datum: 4_000_000, type: 'quantitative' },
      x2: { datum: DOMAIN_MAX },
    });
  });

  it('clamps both ends of a band spanning the fixed domain', () => {
    const output = applyReferenceLines(
      unitSpec(),
      [computedBand(-1_000_000, 6_000_000)],
      fixedColumnSheet(),
    );

    expect(output.layer).toHaveLength(2);
    const band = output.layer[1];
    expect(band.mark.clip).toBe(true);
    expect(band.encoding.x.datum).toBe(DOMAIN_MIN);
    expect(band.encoding.x2.datum).toBe(DOMAIN_MAX);
  });
});
