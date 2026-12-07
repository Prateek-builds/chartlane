// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/** Mark shapes (Vega names) with a glyph for legends, and Tableau-style shape palettes. */
export const SHAPE_OPTIONS = [
  { value: 'circle', glyph: '●' },
  { value: 'square', glyph: '■' },
  { value: 'cross', glyph: '✚' },
  { value: 'diamond', glyph: '◆' },
  { value: 'triangle-up', glyph: '▲' },
  { value: 'triangle-down', glyph: '▼' },
  { value: 'triangle-left', glyph: '◀' },
  { value: 'triangle-right', glyph: '▶' },
  { value: 'arrow', glyph: '➜' },
  { value: 'wedge', glyph: '◢' },
  { value: 'stroke', glyph: '│' },
] as const;

export function glyphFor(shape: string): string {
  return SHAPE_OPTIONS.find((option) => option.value === shape)?.glyph ?? '…';
}

/** The order Vega-Lite assigns shapes to members when no palette is set. */
export const DEFAULT_SHAPES = ['circle', 'square', 'cross', 'diamond', 'triangle-up', 'triangle-down', 'triangle-right', 'triangle-left'];

export const SHAPE_PALETTES: { id: string; label: string; shapes: string[] }[] = [
  { id: 'default', label: 'Default', shapes: DEFAULT_SHAPES },
  { id: 'filled', label: 'Filled', shapes: ['circle', 'square', 'diamond', 'triangle-up', 'triangle-down', 'triangle-left', 'triangle-right', 'wedge'] },
  { id: 'arrows', label: 'Arrows', shapes: ['arrow', 'triangle-up', 'triangle-down', 'triangle-left', 'triangle-right', 'wedge'] },
  { id: 'crosses', label: 'Crosses and lines', shapes: ['cross', 'stroke', 'wedge', 'arrow'] },
];

/** Assign a palette's shapes to the members in order (repeating when there are more members than shapes). */
export function applyShapePalette(members: string[], paletteId: string): Record<string, string> {
  const palette = SHAPE_PALETTES.find((item) => item.id === paletteId)?.shapes ?? DEFAULT_SHAPES;
  return Object.fromEntries(members.map((member, index) => [member, palette[index % palette.length]!]));
}
