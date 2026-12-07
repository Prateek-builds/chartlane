// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// Packed (squarified) treemap: Vega-Lite has no treemap layout, so the
// rectangles are laid out here and drawn as plain rects in pixel space.
export interface TreemapItem {
  label: string;
  value: number;
  color: unknown;
  tooltip: Record<string, unknown>;
}

export interface TreemapRect extends TreemapItem {
  x: number;
  y: number;
  x2: number;
  y2: number;
}

function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

/** Bruls/Huizing/van Wijk squarified layout, largest first. */
export function squarify(items: TreemapItem[], width: number, height: number): TreemapRect[] {
  const positive = items
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = positive.reduce((sum, item) => sum + item.value, 0);
  if (positive.length === 0 || total <= 0) return [];

  const scale = (width * height) / total;
  const areas = positive.map((item) => item.value * scale);
  const out: TreemapRect[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let i = 0;

  while (i < positive.length) {
    const side = Math.min(w, h);
    let end = i + 1;
    while (end < positive.length && worst(areas.slice(i, end + 1), side) <= worst(areas.slice(i, end), side)) {
      end += 1;
    }
    const rowAreas = areas.slice(i, end);
    const rowSum = rowAreas.reduce((a, b) => a + b, 0);
    if (w >= h) {
      const rw = rowSum / h;
      let cy = y;
      rowAreas.forEach((area, k) => {
        const rh = area / rw;
        out.push({ ...positive[i + k]!, x, y: cy, x2: x + rw, y2: cy + rh });
        cy += rh;
      });
      x += rw;
      w -= rw;
    } else {
      const rh = rowSum / w;
      let cx = x;
      rowAreas.forEach((area, k) => {
        const rw = area / rh;
        out.push({ ...positive[i + k]!, x: cx, y, x2: cx + rw, y2: y + rh });
        cx += rw;
      });
      y += rh;
      h -= rh;
    }
    i = end;
  }
  return out;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex(rgb: number[]): string {
  return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** Relative luminance (0 dark .. 1 light). */
export function luminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Tableau picks white or dark labels by the fill's contrast. */
export function labelColorFor(fill: string): string {
  return luminance(fill) > 0.4 ? '#222222' : '#ffffff';
}

export function fillFor(
  rects: TreemapRect[],
  colorIsMeasure: boolean,
  range: string[],
  quantize: boolean,
): string[] {
  if (colorIsMeasure) {
    const values = rects.map((r) => Number(r.color));
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    return values.map((v) => {
      const t = hi > lo ? (v - lo) / (hi - lo) : 0;
      if (quantize) return range[Math.min(range.length - 1, Math.floor(t * range.length))]!;
      const pos = t * (range.length - 1);
      const i = Math.min(range.length - 2, Math.floor(pos));
      const a = hexToRgb(range[Math.max(0, i)]!);
      const b = hexToRgb(range[Math.min(range.length - 1, i + 1)]!);
      if (!a || !b) return range[0]!;
      const f = pos - i;
      return toHex(a.map((v0, k) => v0 + (b[k]! - v0) * f));
    });
  }
  const domain = Array.from(new Set(rects.map((r) => String(r.color)))).sort();
  return rects.map((r) => range[domain.indexOf(String(r.color)) % range.length]!);
}

export function treemapSpec(
  items: TreemapItem[],
  width: number,
  height: number,
  colorIsMeasure: boolean,
  colorScale: { range?: unknown; type?: string } = {},
): object {
  const base = squarify(items, width, height);
  const range = Array.isArray(colorScale.range)
    ? (colorScale.range as unknown[]).filter((c): c is string => typeof c === 'string' && hexToRgb(c) !== null)
    : [];
  const fills = range.length >= 2 ? fillFor(base, colorIsMeasure, range, colorScale.type === 'quantize') : null;
  const rects = base.map((rect, i) => ({
    ...rect,
    ...rect.tooltip,
    fill: fills ? fills[i] : null,
    textColor: fills ? labelColorFor(fills[i]!) : '#ffffff',
  }));
  const color: Record<string, unknown> = fills
    ? { field: 'fill', type: 'nominal', scale: null, legend: null }
    : { field: 'color', type: colorIsMeasure ? 'quantitative' : 'nominal', legend: null };
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    width,
    height,
    data: { values: rects },
    config: { view: { stroke: null } },
    layer: [
      {
        mark: { type: 'rect', stroke: '#ffffff', strokeWidth: 1.5 },
        encoding: {
          x: { field: 'x', type: 'quantitative', scale: { domain: [0, width], nice: false }, axis: null },
          x2: { field: 'x2' },
          y: { field: 'y', type: 'quantitative', scale: { domain: [height, 0], nice: false }, axis: null },
          y2: { field: 'y2' },
          color,
          tooltip: Object.keys(items[0]?.tooltip ?? {}).map((key) => ({ field: key, type: 'nominal' })),
        },
      },
      {
        transform: [{ filter: '(datum.x2 - datum.x) > 46 && (datum.y2 - datum.y) > 18' }],
        mark: { type: 'text', align: 'left', baseline: 'top', dx: 4, dy: 3, fontSize: 11 },
        encoding: {
          x: { field: 'x', type: 'quantitative', scale: { domain: [0, width], nice: false }, axis: null },
          y: { field: 'y', type: 'quantitative', scale: { domain: [height, 0], nice: false }, axis: null },
          text: { field: 'label', type: 'nominal' },
          color: { field: 'textColor', type: 'nominal', scale: null, legend: null },
        },
      },
    ],
  };
}
