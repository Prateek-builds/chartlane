// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  DEFAULT_DIVERGING,
  DEFAULT_MARK_COLOR,
  DEFAULT_PALETTE,
  DEFAULT_SEQUENTIAL,
  NULL_COLOR,
  OTHER_COLOR,
  PALETTES,
  RAMPS,
  categorical,
  isDivergingRamp,
  ramp,
  rampColor,
} from './palettes';

describe('palette data', () => {
  it('has the expected palette lengths', () => {
    expect(PALETTES.tableau10).toHaveLength(10);
    expect(PALETTES.tableau20).toHaveLength(20);
    expect(PALETTES.tableau10Classic).toHaveLength(10);
    expect(PALETTES.colorBlind10).toHaveLength(10);
    expect(PALETTES.trafficLight).toHaveLength(3);
  });

  it('starts tableau10 with the expected colour', () => {
    expect(PALETTES.tableau10[0]).toBe('#4e79a7');
  });

  it('uses only lower-case six-digit hex colours', () => {
    const colourGroups = [...Object.values(PALETTES), ...Object.values(RAMPS)];

    for (const colours of colourGroups) {
      for (const colour of colours) {
        expect(colour).toMatch(/^#[0-9a-f]{6}$/);
      }
    }

    for (const colour of [NULL_COLOR, OTHER_COLOR, DEFAULT_MARK_COLOR]) {
      expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('exposes the expected defaults and special colours', () => {
    expect(DEFAULT_PALETTE).toBe('tableau10');
    expect(DEFAULT_SEQUENTIAL).toBe('blue');
    expect(DEFAULT_DIVERGING).toBe('orangeBlue');
    expect(NULL_COLOR).toBe('#cccccc');
    expect(OTHER_COLOR).toBe('#bab0ac');
    expect(DEFAULT_MARK_COLOR).toBe('#4e79a7');
  });
});

describe('categorical', () => {
  it('falls back to the default palette for missing or unknown names', () => {
    expect(categorical()).toEqual(PALETTES[DEFAULT_PALETTE]);
    expect(categorical('unknown')).toEqual(PALETTES[DEFAULT_PALETTE]);
  });

  it('cycles the palette when n exceeds its length', () => {
    const result = categorical('tableau10', 12);

    expect(result).toHaveLength(12);
    expect(result).toEqual([
      ...PALETTES.tableau10,
      ...PALETTES.tableau10.slice(0, 2),
    ]);
  });

  it('returns a fresh array on every call', () => {
    const first = categorical();
    const second = categorical();

    expect(first).not.toBe(second);
    expect(first).not.toBe(PALETTES.tableau10);

    first[0] = '#000000';
    expect(second[0]).toBe('#4e79a7');
    expect(PALETTES.tableau10[0]).toBe('#4e79a7');
  });
});

describe('rampColor', () => {
  it('returns endpoints and interpolates the midpoint', () => {
    const stops = ['#000000', '#ffffff'];

    expect(rampColor(stops, 0)).toBe('#000000');
    expect(rampColor(stops, 1)).toBe('#ffffff');
    expect(rampColor(stops, 0.5)).toBe('#808080');
  });

  it('clamps t to the unit interval', () => {
    const stops = ['#000000', '#ffffff'];

    expect(rampColor(stops, -1)).toBe('#000000');
    expect(rampColor(stops, 2)).toBe('#ffffff');
  });

  it('interpolates between evenly spaced multi-stop colours', () => {
    expect(rampColor(['#000000', '#808080', '#ffffff'], 0.25)).toBe('#404040');
    expect(rampColor(['#000000', '#808080', '#ffffff'], 0.5)).toBe('#808080');
  });

  it('handles empty and single-stop arrays', () => {
    expect(rampColor([], 0.5)).toBe(NULL_COLOR);
    expect(rampColor(['#123456'], 0.5)).toBe('#123456');
  });
});

describe('ramp', () => {
  it('returns the first and last stops when n is two', () => {
    expect(ramp('blue', 2)).toEqual([
      RAMPS.blue[0],
      RAMPS.blue[RAMPS.blue.length - 1],
    ]);
  });

  it('returns the requested number of colours and defaults to five', () => {
    expect(ramp('blue')).toHaveLength(5);
    expect(ramp('blue', 7)).toHaveLength(7);
    expect(ramp('blue', 0)).toEqual([]);
  });

  it('returns the midpoint colour when n is one', () => {
    expect(ramp('blue', 1)).toEqual([rampColor(RAMPS.blue, 0.5)]);
  });

  it('falls back to the default sequential ramp for unknown names', () => {
    expect(ramp('unknown', 5)).toEqual(ramp(DEFAULT_SEQUENTIAL, 5));
    expect(ramp(undefined, 5)).toEqual(ramp('blue', 5));
  });
});

describe('isDivergingRamp', () => {
  it('identifies all diverging ramps', () => {
    expect(isDivergingRamp('orangeBlue')).toBe(true);
    expect(isDivergingRamp('redGreen')).toBe(true);
    expect(isDivergingRamp('redBlue')).toBe(true);
  });

  it('returns false for sequential and unknown ramps', () => {
    expect(isDivergingRamp('blue')).toBe(false);
    expect(isDivergingRamp('gray')).toBe(false);
    expect(isDivergingRamp('unknown')).toBe(false);
  });
});
