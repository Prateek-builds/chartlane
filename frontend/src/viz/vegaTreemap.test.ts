// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { squarify } from './vegaTreemap';

describe('squarify', () => {
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ label: `m${i}`, value, color: value, tooltip: {} }));
  it('tiles the whole area without overlap, areas proportional to value', () => {
    const rects = squarify(items, 600, 400);
    expect(rects).toHaveLength(7);
    const area = rects.reduce((sum, r) => sum + (r.x2 - r.x) * (r.y2 - r.y), 0);
    expect(area).toBeCloseTo(240000, 3);
    const first = rects[0]!;
    expect((first.x2 - first.x) * (first.y2 - first.y)).toBeCloseTo((6 / 24) * 240000, 3);
  });
  it('keeps rectangles fairly square (not strips)', () => {
    for (const r of squarify(items, 600, 400)) {
      const ratio = Math.max((r.x2 - r.x) / (r.y2 - r.y), (r.y2 - r.y) / (r.x2 - r.x));
      expect(ratio).toBeLessThan(4);
    }
  });
});

import { labelColorFor, treemapSpec } from './vegaTreemap';
describe('treemap label contrast', () => {
  it('uses dark text on pale fills and white on dark fills', () => {
    expect(labelColorFor('#eeffbb')).toBe('#222222');
    expect(labelColorFor('#1a2f80')).toBe('#ffffff');
  });
  it('assigns each rect its own label colour from the measure ramp', () => {
    const items = [10, 1].map((v, i) => ({ label: `m${i}`, value: v, color: v, tooltip: {} }));
    const spec: any = treemapSpec(items, 100, 100, true, { range: ['#eeffbb', '#1a2f80'] });
    const byLabel = Object.fromEntries(spec.data.values.map((r: any) => [r.label, r.textColor]));
    expect(byLabel.m0).toBe('#ffffff');
    expect(byLabel.m1).toBe('#222222');
  });
});
