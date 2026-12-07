// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { packCircles, packedSpec } from './vegaPacked';

const items = [
  { label: 'Consumer', value: 1160000, color: 'Consumer', tooltip: { Segment: 'Consumer' } },
  { label: 'Corporate', value: 706000, color: 'Corporate', tooltip: { Segment: 'Corporate' } },
  { label: 'Home Office', value: 429000, color: 'Home Office', tooltip: { Segment: 'Home Office' } },
];

it('packs circles without overlap, inside the pane, with area proportional to the value', () => {
  const circles = packCircles(items, 600, 400);
  expect(circles).toHaveLength(3);
  for (const c of circles) {
    expect(c.x - c.r).toBeGreaterThanOrEqual(0);
    expect(c.x + c.r).toBeLessThanOrEqual(600);
    expect(c.y - c.r).toBeGreaterThanOrEqual(0);
    expect(c.y + c.r).toBeLessThanOrEqual(400);
  }
  for (let a = 0; a < circles.length; a += 1) {
    for (let b = a + 1; b < circles.length; b += 1) {
      const d = Math.hypot(circles[a].x - circles[b].x, circles[a].y - circles[b].y);
      expect(d).toBeGreaterThanOrEqual(circles[a].r + circles[b].r - 0.01);
    }
  }
  // radius ordered like the measure, area ~ value
  expect(circles[0].r).toBeGreaterThan(circles[1].r);
  expect(circles[1].r).toBeGreaterThan(circles[2].r);
  expect((circles[0].r ** 2) / (circles[2].r ** 2)).toBeCloseTo(1160000 / 429000, 3);
});

it('skips non-positive values and builds a circle + label spec', () => {
  expect(packCircles([{ ...items[0], value: 0 }], 100, 100)).toEqual([]);
  const spec = packedSpec(items, 600, 400, false) as any;
  expect(spec.layer[0].mark.type).toBe('circle');
  expect(spec.data.values).toHaveLength(3);
  expect(spec.data.values[0].area).toBeGreaterThan(spec.data.values[2].area);
});
