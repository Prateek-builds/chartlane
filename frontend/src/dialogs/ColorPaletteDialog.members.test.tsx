// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ColorPaletteDialog } from './ColorPaletteDialog';
import { buildVegaSpec } from '../viz/vegaSpec';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';

describe('Edit Colors: member colours', () => {
  it('reads Tableau 10 and assigns Furniture a custom red', () => {
    const onSave = vi.fn();
    render(
      <ColorPaletteDialog kind="categorical" value="tableau10" members={['Furniture', 'Technology']} onSave={onSave} onClose={() => undefined} />,
    );
    expect(screen.getByRole('option', { name: 'Tableau 10' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Color Blind' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cp-member-Furniture'));
    fireEvent.change(screen.getByTestId('cp-custom-color'), { target: { value: '#ff0000' } });
    expect(screen.getByTestId('cp-member-swatch-Furniture')).toHaveStyle({ background: '#ff0000' });
    fireEvent.click(screen.getByTestId('cp-save'));
    expect(onSave).toHaveBeenCalledWith('tableau10', { Furniture: '#ff0000' });
  });

  it('puts the assigned colour in the colour scale (and so the legend)', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [{ field: 'Category', agg: 'NONE', discrete: true } as never];
    sheet.columns = [{ field: 'Sales', agg: 'SUM', discrete: false } as never];
    sheet.marks.color = { field: 'Category', agg: 'NONE', discrete: true } as never;
    sheet.marks.colorMap = { Furniture: '#ff0000' };
    const r = {
      columns: [
        { key: 'c0', name: 'Category', field: 'Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
        { key: 'c2', name: 'Category', field: 'Category', shelf: 'color', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
      ],
      rows: [['Furniture', 1, 'Furniture'], ['Technology', 2, 'Technology']],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    } as unknown as QueryResult;
    const spec: any = buildVegaSpec(sheet, r);
    const scale = (spec.encoding ?? spec.layer?.[0]?.encoding).color.scale;
    expect(scale.domain).toEqual(['Furniture', 'Technology']);
    expect(scale.range[0]).toBe('#ff0000');
  });
});
