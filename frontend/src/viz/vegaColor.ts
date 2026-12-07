// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  DEFAULT_DIVERGING,
  DEFAULT_SEQUENTIAL,
  PALETTES,
  RAMPS,
  categorical,
  ramp,
  rampColor,
} from '../theme/palettes';
import type { ColorPalette, PaletteSpec } from '../types';

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function defaultEndpoints(spec: PaletteSpec): [string, string] {
  const defaults =
    RAMPS[spec.type === 'diverging' ? DEFAULT_DIVERGING : DEFAULT_SEQUENTIAL];

  return [
    spec.low ?? defaults[0],
    spec.high ?? defaults[defaults.length - 1],
  ];
}

export function measureColorScale(
  palette: ColorPalette | null | undefined,
): object {
  if (palette === undefined || palette === null) {
    return { range: ramp(DEFAULT_SEQUENTIAL, 5) };
  }

  if (typeof palette === 'string') {
    if (hasOwn(RAMPS, palette)) {
      return { range: RAMPS[palette] };
    }
    return { scheme: palette };
  }

  const spec: PaletteSpec = palette;
  const [low, high] = defaultEndpoints(spec);
  const stops =
    spec.type === 'diverging'
      ? [low, spec.mid ?? '#f5f5f5', high]
      : [low, high];

  let range = stops;
  if (spec.type === 'stepped') {
    const steps = spec.steps ?? 5;
    range = Array.from({ length: steps }, (_, index) => {
      const position = steps === 1 ? 0.5 : index / (steps - 1);
      return rampColor([low, high], position);
    });
  }

  if (spec.reverse) {
    range = [...range].reverse();
  }

  const scale: Record<string, unknown> =
    spec.type === 'stepped'
      ? { type: 'quantize', nice: true, range }
      : { range };

  const centeredDiverging =
    spec.type === 'diverging' && spec.center !== undefined;

  if (centeredDiverging) {
    scale.domainMid = spec.center;
  }

  if (typeof spec.min === 'number' && typeof spec.max === 'number') {
    if (centeredDiverging) {
      scale.domainMin = spec.min;
      scale.domainMax = spec.max;
    } else {
      scale.domain = [spec.min, spec.max];
    }
  }

  return scale;
}

export function colorScaleFor(
  palette: ColorPalette | null | undefined,
  role: 'dimension' | 'measure',
): object {
  if (role === 'dimension') {
    if (typeof palette === 'string') {
      if (hasOwn(PALETTES, palette)) {
        return { range: categorical(palette) };
      }
      return { scheme: palette };
    }
    return { range: categorical() };
  }

  return measureColorScale(palette);
}
