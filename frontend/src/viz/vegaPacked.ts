// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// Packed bubbles (Tableau's Chart Picker "Packed bubbles"): circles whose area is
// proportional to the Size measure, packed together inside the pane. Vega-Lite
// has no circle packing, so the circles are laid out here and drawn in pixel space.
import { packEnclose, packSiblings } from 'd3-hierarchy';
import { fillFor, hexToRgb, labelColorFor } from './vegaTreemap';
import type { TreemapItem } from './vegaTreemap';

export interface PackedCircle extends TreemapItem {
  x: number;
  y: number;
  r: number;
}

/** Packs the items into a width x height pane: area ~ value, no overlaps, centred, as large as fits. */
export function packCircles(items: TreemapItem[], width: number, height: number): PackedCircle[] {
  const positive = items.filter((item) => Number.isFinite(item.value) && item.value > 0);
  if (positive.length === 0) return [];
  const circles = positive.map((item) => ({ item, r: Math.sqrt(item.value), x: 0, y: 0 }));
  packSiblings(circles);
  const enclosing = packEnclose(circles);
  if (!enclosing) return [];
  const margin = 4;
  const scale = Math.max(
    0,
    (Math.min(width, height) / 2 - margin) / Math.max(enclosing.r, Number.EPSILON),
  );
  return circles.map((circle) => ({
    ...circle.item,
    x: width / 2 + (circle.x - enclosing.x) * scale,
    y: height / 2 + (circle.y - enclosing.y) * scale,
    r: circle.r * scale,
  }));
}

export function packedSpec(
  items: TreemapItem[],
  width: number,
  height: number,
  colorIsMeasure: boolean,
  colorScale: { range?: unknown; type?: string } = {},
): object {
  const base = packCircles(items, width, height);
  const range = Array.isArray(colorScale.range)
    ? (colorScale.range as unknown[]).filter((c): c is string => typeof c === 'string' && hexToRgb(c) !== null)
    : [];
  const asRects = base.map((circle) => ({ ...circle, x2: circle.x, y2: circle.y }));
  const fills = range.length >= 2 ? fillFor(asRects, colorIsMeasure, range, colorScale.type === 'quantize') : null;
  const circles = base.map((circle, index) => ({
    ...circle,
    ...circle.tooltip,
    area: Math.PI * circle.r * circle.r,
    fill: fills ? fills[index] : null,
    textColor: fills ? labelColorFor(fills[index]!) : '#ffffff',
  }));
  const color: Record<string, unknown> = fills
    ? { field: 'fill', type: 'nominal', scale: null, legend: null }
    : { field: 'color', type: colorIsMeasure ? 'quantitative' : 'nominal', legend: null };
  const x = { field: 'x', type: 'quantitative', scale: { domain: [0, width], nice: false }, axis: null };
  const y = { field: 'y', type: 'quantitative', scale: { domain: [height, 0], nice: false }, axis: null };
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    width,
    height,
    data: { values: circles },
    config: { view: { stroke: null } },
    layer: [
      {
        mark: { type: 'circle', stroke: '#ffffff', strokeWidth: 1, opacity: 0.95 },
        encoding: {
          x,
          y,
          size: { field: 'area', type: 'quantitative', scale: null, legend: null },
          color,
          tooltip: Object.keys(items[0]?.tooltip ?? {}).map((key) => ({ field: key, type: 'nominal' })),
        },
      },
      {
        transform: [{ filter: 'datum.r > 16' }],
        mark: { type: 'text', align: 'center', baseline: 'middle', fontSize: 11 },
        encoding: {
          x,
          y,
          text: { field: 'label', type: 'nominal' },
          color: { field: 'textColor', type: 'nominal', scale: null, legend: null },
        },
      },
    ],
  };
}
