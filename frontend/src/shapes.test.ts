// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { applyShapePalette, glyphFor, SHAPE_PALETTES } from './shapes';

it('palettes assign their shapes to the members in order, repeating when needed', () => {
  expect(SHAPE_PALETTES.map((p) => p.id)).toEqual(['default', 'filled', 'arrows', 'crosses']);
  expect(applyShapePalette(['A', 'B'], 'arrows')).toEqual({ A: 'arrow', B: 'triangle-up' });
  const many = applyShapePalette(['a', 'b', 'c', 'd', 'e'], 'crosses');
  expect(many.e).toBe('cross');
  expect(glyphFor('arrow')).toBe('➜');
});
