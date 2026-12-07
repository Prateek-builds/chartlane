// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export const PALETTES: Record<string, string[]> = {
  tableau10: [
    '#4e79a7',
    '#f28e2b',
    '#e15759',
    '#76b7b2',
    '#59a14f',
    '#edc948',
    '#b07aa1',
    '#ff9da7',
    '#9c755f',
    '#bab0ac',
  ],
  tableau20: [
    '#4e79a7',
    '#a0cbe8',
    '#f28e2b',
    '#ffbe7d',
    '#59a14f',
    '#8cd17d',
    '#b6992d',
    '#f1ce63',
    '#499894',
    '#86bcb6',
    '#e15759',
    '#ff9d9a',
    '#79706e',
    '#bab0ac',
    '#d37295',
    '#fabfd2',
    '#b07aa1',
    '#d4a6c8',
    '#9d7660',
    '#d7b5a6',
  ],
  tableau10Classic: [
    '#1f77b4',
    '#ff7f0e',
    '#2ca02c',
    '#d62728',
    '#9467bd',
    '#8c564b',
    '#e377c2',
    '#7f7f7f',
    '#bcbd22',
    '#17becf',
  ],
  tableau10Medium: [
    '#729ece',
    '#ff9e4a',
    '#67bf5c',
    '#ed665d',
    '#ad8bc9',
    '#a8786e',
    '#ed97ca',
    '#a2a2a2',
    '#cdcc5d',
    '#6dccda',
  ],
  tableau10Light: [
    '#aec7e8',
    '#ffbb78',
    '#98df8a',
    '#ff9896',
    '#c5b0d5',
    '#c49c94',
    '#f7b6d2',
    '#c7c7c7',
    '#dbdb8d',
    '#9edae5',
  ],
  colorBlind10: [
    '#1170aa',
    '#fc7d0b',
    '#a3acb9',
    '#57606c',
    '#5fa2ce',
    '#c85200',
    '#7b848f',
    '#a3cce9',
    '#ffbc79',
    '#c8d0d9',
  ],
  trafficLight: ['#b60a1c', '#e39802', '#309143'],
  trafficLightDull: ['#bf6a6a', '#d3bf6f', '#6aa56a'],
};

export const DEFAULT_PALETTE = 'tableau10';
export const NULL_COLOR = '#cccccc';
export const OTHER_COLOR = '#bab0ac';
export const DEFAULT_MARK_COLOR = '#4e79a7';

export const RAMPS: Record<string, string[]> = {
  blue: ['#e3edf8', '#9bbfdd', '#4e79a7', '#1f4e79'],
  orange: ['#fde4cc', '#f9b47b', '#f28e2b', '#b5560a'],
  green: ['#e0f1da', '#9ed28d', '#59a14f', '#2d6b2a'],
  red: ['#fddcdc', '#f4a09f', '#e15759', '#a02a2c'],
  gray: ['#f0f0f0', '#bdbdbd', '#7f7f7f', '#333333'],
  orangeBlue: ['#d9822b', '#f2c999', '#f5f5f5', '#9ec2de', '#2b5c8a'],
  redGreen: ['#b60a1c', '#e8a0a0', '#f5f5f5', '#8ac48e', '#309143'],
  redBlue: ['#b2182b', '#ef8a62', '#f5f5f5', '#67a9cf', '#2166ac'],
};

export const DEFAULT_SEQUENTIAL = 'blue';
export const DEFAULT_DIVERGING = 'orangeBlue';

export function categorical(name?: string, n?: number): string[] {
  const palette = PALETTES[name ?? DEFAULT_PALETTE] ?? PALETTES[DEFAULT_PALETTE];

  if (n === undefined) {
    return [...palette];
  }

  return Array.from({ length: n }, (_, index) => palette[index % palette.length]);
}

export function rampColor(stops: string[], t: number): string {
  if (stops.length === 0) {
    return NULL_COLOR;
  }
  if (stops.length === 1) {
    return stops[0];
  }

  const clamped = Math.min(1, Math.max(0, t));
  if (clamped === 0) {
    return stops[0];
  }
  if (clamped === 1) {
    return stops[stops.length - 1];
  }

  const position = clamped * (stops.length - 1);
  const lowerIndex = Math.floor(position);
  const fraction = position - lowerIndex;
  const lower = stops[lowerIndex];
  const upper = stops[lowerIndex + 1];
  let result = '#';

  for (const offset of [1, 3, 5]) {
    const lowerChannel = parseInt(lower.slice(offset, offset + 2), 16);
    const upperChannel = parseInt(upper.slice(offset, offset + 2), 16);
    const channel = Math.round(
      lowerChannel + (upperChannel - lowerChannel) * fraction,
    );
    result += channel.toString(16).padStart(2, '0');
  }

  return result;
}

export function ramp(name?: string, n: number = 5): string[] {
  const stops = RAMPS[name ?? DEFAULT_SEQUENTIAL] ?? RAMPS[DEFAULT_SEQUENTIAL];

  if (n <= 0) {
    return [];
  }
  if (n === 1) {
    return [rampColor(stops, 0.5)];
  }

  return Array.from({ length: n }, (_, index) =>
    rampColor(stops, index / (n - 1)),
  );
}

export function isDivergingRamp(name: string): boolean {
  return name === 'orangeBlue' || name === 'redGreen' || name === 'redBlue';
}

/** Palette names as Tableau writes them (the ids above are Vega-style). */
export const PALETTE_LABELS: Record<string, string> = {
  tableau10: 'Tableau 10',
  tableau20: 'Tableau 20',
  tableau10Classic: 'Tableau 10 Classic',
  tableau10Medium: 'Tableau 10 Medium',
  tableau10Light: 'Tableau 10 Light',
  colorBlind10: 'Color Blind',
  trafficLight: 'Traffic Light',
  trafficLightDull: 'Traffic Light - Dull',
  blue: 'Blue',
  orange: 'Orange',
  green: 'Green',
  red: 'Red',
  gray: 'Gray',
  orangeBlue: 'Orange-Blue Diverging',
  redGreen: 'Red-Green Diverging',
  redBlue: 'Red-Blue Diverging',
};

export function paletteLabel(id: string): string {
  return PALETTE_LABELS[id] ?? id;
}
