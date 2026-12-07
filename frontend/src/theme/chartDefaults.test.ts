// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import { tableauVegaConfig } from './chartDefaults';
import { TOKENS } from './tokens';

type RangeConfig = {
  category: string[];
  ramp: string[];
  diverging: string[];
  ordinal: string[];
};

describe('tableauVegaConfig', () => {
  it('provides the default worksheet styling', () => {
    const config = tableauVegaConfig();
    const title = config.title as { fontSize: number };
    const axis = config.axis as { labelColor: string; gridColor: string };
    const range = config.range as RangeConfig;
    const legend = config.legend as { symbolType: string };
    const axisX = config.axisX as { grid: boolean };
    const bar = config.bar as { fill: string };
    const scale = config.scale as {
      bandPaddingInner: number;
      bandPaddingOuter: number;
    };

    expect(config.font).toBe(TOKENS['font-chart']);
    expect(title.fontSize).toBe(20);
    expect(axis.labelColor).toBe('#666666');
    expect(axis.gridColor).toBe('#ececec');
    expect(range.category[0]).toBe('#4e79a7');
    expect(range.category).toHaveLength(10);
    expect(legend.symbolType).toBe('square');
    expect(axisX.grid).toBe(false);
    expect(bar.fill).toBe('#4e79a7');
    expect(scale.bandPaddingInner).toBe(0.2);
    expect(scale.bandPaddingOuter).toBe(0.1);
  });

  it('supports tableau20 and falls back for an unknown palette', () => {
    const twenty = tableauVegaConfig({ palette: 'tableau20' })
      .range as RangeConfig;
    expect(twenty.category).toHaveLength(20);

    const fallback = tableauVegaConfig({ palette: 'not-a-palette' })
      .range as RangeConfig;
    const defaults = tableauVegaConfig().range as RangeConfig;
    expect(fallback.category).toEqual(defaults.category);
  });

  it('creates five hexadecimal colors for each ramp', () => {
    const range = tableauVegaConfig().range as RangeConfig;

    for (const colors of [range.ramp, range.diverging, range.ordinal]) {
      expect(colors).toHaveLength(5);
      expect(colors.every((color) => /^#[0-9a-f]{6}$/i.test(color))).toBe(true);
    }
  });
});

describe('chart tooltip CSS', () => {
  it('styles the Vega tooltip with ChartLane tokens', () => {
    const css = readFileSync('src/theme/chart.css', 'utf8');

    expect(css).toContain('#vg-tooltip-element');
    expect(css).toContain('border: 1px solid var(--border-card)');
    expect(css).toContain('box-shadow: 1px 2px 1px rgba(36,36,36,.22)');
    expect(css).toContain('border-radius: 1px');
    expect(css).not.toContain('system-ui');
  });
});
