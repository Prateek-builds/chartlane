// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIVERGING,
  DEFAULT_SEQUENTIAL,
  RAMPS,
  categorical,
  ramp,
  rampColor,
} from '../theme/palettes';
import { colorScaleFor } from './vegaColor';

describe('colorScaleFor', () => {
  it('uses categorical ranges for dimensions and schemes for other names', () => {
    expect(colorScaleFor('colorBlind10', 'dimension')).toEqual({
      range: categorical('colorBlind10'),
    });
    expect(colorScaleFor('category10', 'dimension')).toEqual({
      scheme: 'category10',
    });
    expect(colorScaleFor(null, 'dimension')).toEqual({
      range: categorical(),
    });
    expect(colorScaleFor({ type: 'sequential' }, 'dimension')).toEqual({
      range: categorical(),
    });
  });

  it('provides measure defaults and supports named ramps and schemes', () => {
    const defaultScale = { range: ramp(DEFAULT_SEQUENTIAL, 5) };

    expect(colorScaleFor(undefined, 'measure')).toEqual(defaultScale);
    expect(colorScaleFor(null, 'measure')).toEqual(defaultScale);
    expect(colorScaleFor('red', 'measure')).toEqual({
      range: RAMPS['red'],
    });
    expect(colorScaleFor('viridis', 'measure')).toEqual({
      scheme: 'viridis',
    });
  });

  it('builds sequential ranges from custom colors or default endpoints', () => {
    const defaults = RAMPS[DEFAULT_SEQUENTIAL];

    expect(
      colorScaleFor(
        { type: 'sequential', low: '#000000', high: '#ffffff' },
        'measure',
      ),
    ).toEqual({ range: ['#000000', '#ffffff'] });

    expect(colorScaleFor({ type: 'sequential' }, 'measure')).toEqual({
      range: [defaults[0], defaults[defaults.length - 1]],
    });
  });

  it('builds diverging ranges and retains the legacy low/high shape', () => {
    const defaults = RAMPS[DEFAULT_DIVERGING];

    expect(colorScaleFor({ type: 'diverging' }, 'measure')).toEqual({
      range: [
        defaults[0],
        '#f5f5f5',
        defaults[defaults.length - 1],
      ],
    });

    expect(
      colorScaleFor(
        { type: 'diverging', low: '#b2182b', high: '#2166ac' },
        'measure',
      ),
    ).toEqual({
      range: ['#b2182b', '#f5f5f5', '#2166ac'],
    });
  });

  it('reverses continuous and stepped ranges', () => {
    expect(
      colorScaleFor(
        {
          type: 'diverging',
          low: '#111111',
          mid: '#222222',
          high: '#333333',
          reverse: true,
        },
        'measure',
      ),
    ).toEqual({ range: ['#333333', '#222222', '#111111'] });

    expect(
      colorScaleFor(
        {
          type: 'stepped',
          low: '#000000',
          high: '#ffffff',
          steps: 3,
          reverse: true,
        },
        'measure',
      ),
    ).toEqual({
      type: 'quantize',
      nice: true,
      range: ['#ffffff', '#808080', '#000000'],
    });
  });

  it('creates quantize scales with interpolated stepped colors', () => {
    expect(
      colorScaleFor(
        {
          type: 'stepped',
          low: '#000000',
          high: '#ffffff',
          steps: 3,
        },
        'measure',
      ),
    ).toEqual({
      type: 'quantize',
      nice: true,
      range: ['#000000', '#808080', '#ffffff'],
    });

    const defaults = RAMPS[DEFAULT_SEQUENTIAL];
    const low = defaults[0];
    const high = defaults[defaults.length - 1];

    expect(colorScaleFor({ type: 'stepped' }, 'measure')).toEqual({
      type: 'quantize',
      nice: true,
      range: Array.from({ length: 5 }, (_, index) =>
        rampColor([low, high], index / 4),
      ),
    });
  });

  it('adds a diverging midpoint and separate domain bounds when centered', () => {
    expect(
      colorScaleFor(
        {
          type: 'diverging',
          low: '#d9822b',
          high: '#2b5c8a',
          center: 0,
          min: -10,
          max: 10,
        },
        'measure',
      ),
    ).toEqual({
      range: ['#d9822b', '#f5f5f5', '#2b5c8a'],
      domainMid: 0,
      domainMin: -10,
      domainMax: 10,
    });
  });

  it('uses explicit numeric domains for non-centered scales', () => {
    expect(
      colorScaleFor(
        {
          type: 'sequential',
          low: '#000000',
          high: '#ffffff',
          min: 2,
          max: 8,
        },
        'measure',
      ),
    ).toEqual({
      range: ['#000000', '#ffffff'],
      domain: [2, 8],
    });

    expect(
      colorScaleFor(
        {
          type: 'stepped',
          low: '#000000',
          high: '#ffffff',
          steps: 2,
          min: 0,
          max: 1,
        },
        'measure',
      ),
    ).toEqual({
      type: 'quantize',
      nice: true,
      range: ['#000000', '#ffffff'],
      domain: [0, 1],
    });
  });
});
