// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { blankSheetTakesSource, sheetFollowsPick, withNewSource } from './sheetSource';
import { emptySheet, pillFor } from './types';
import type { Field, Workbook } from './types';

const field = (name: string): Field => ({ name, type: 'string', role: 'dimension' }) as Field;
const workbook = { datasources: [], calcs: [], parameters: [] } as unknown as Workbook;
const fields = { old: [field('Category'), field('Profit')], made: [field('Region')] };
const used = { ...emptySheet('old'), rows: [pillFor(field('Category'))], columns: [pillFor(field('Profit'))] };

describe('which source a sheet queries', () => {
  it('moves only a blank sheet to a newly added source', () => {
    expect(withNewSource(emptySheet('old'), 'made').datasource).toBe('made');
    expect(withNewSource(used, 'made')).toBe(used);
    const filtered = { ...emptySheet('old'), filters: [{ kind: 'categorical', field: pillFor(field('Category')) } as never] };
    expect(withNewSource(filtered, 'made')).toBe(filtered);
  });

  it('keeps a working sheet on its source and moves a broken one back to the source that has its fields', () => {
    expect(sheetFollowsPick(used, 'made', workbook, fields)).toBe(false);
    expect(sheetFollowsPick({ ...used, datasource: 'made' }, 'old', workbook, fields)).toBe(true);
    expect(sheetFollowsPick({ ...used, datasource: 'made' }, 'old', workbook, { made: fields.made })).toBe(false);
    expect(sheetFollowsPick(emptySheet('old'), 'made', workbook, fields)).toBe(false);
  });

  it('puts a blank sheet on the pane source when its first fields come from there', () => {
    const first = { ...emptySheet('old'), rows: [pillFor(field('Region'))] };
    expect(blankSheetTakesSource(emptySheet('old'), first, 'made', workbook, fields)).toBe(true);
    expect(blankSheetTakesSource(used, first, 'made', workbook, fields)).toBe(false);
    expect(blankSheetTakesSource(emptySheet('old'), used, 'made', workbook, fields)).toBe(false);
  });
});
