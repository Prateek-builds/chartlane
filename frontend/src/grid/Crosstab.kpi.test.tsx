// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rampColor } from '../theme/palettes';
import { emptySheet, pillFor } from '../types';
import type {
  PaletteSpec,
  QueryColumn,
  QueryResult,
  QueryValue,
  SheetSpec,
} from '../types';
import { Crosstab } from './Crosstab';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeSheet(): SheetSpec {
  const sheet = emptySheet('ds');
  sheet.rows = [pillFor({ name: 'Region', type: 'string', role: 'dimension' })];
  sheet.measureValues = [
    pillFor({ name: 'Sales', type: 'real', role: 'measure' }),
  ];
  sheet.marks.type = 'text';
  return sheet;
}

function makeResult(rows: QueryValue[][]): QueryResult {
  const columns: QueryColumn[] = [
    {
      key: 'region',
      name: 'Region',
      field: 'Region',
      shelf: 'rows',
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'sales',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    },
    {
      key: 'shape',
      name: 'Shape',
      field: 'Shape',
      shelf: 'shape',
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'color',
      name: 'Color',
      field: 'Color',
      shelf: 'color',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'NONE',
    },
  ];

  return {
    columns,
    rows,
    measureNames: ['SUM(Sales)'],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function addShapePill(sheet: SheetSpec): void {
  sheet.marks.shape = pillFor({
    name: 'Shape',
    type: 'string',
    role: 'dimension',
  });
}

function makeColorSheet(palette: PaletteSpec): SheetSpec {
  const sheet = makeSheet();
  sheet.marks.color = pillFor({
    name: 'Color',
    type: 'real',
    role: 'measure',
  });
  sheet.marks.colorPalette = palette;
  return sheet;
}

function cellBackgrounds(): string[] {
  return screen
    .getAllByTestId('xt-cell')
    .map((cell) => cell.style.backgroundColor);
}

function cssColor(color: string): string {
  const element = document.createElement('div');
  element.style.backgroundColor = color;
  return element.style.backgroundColor;
}

describe('Crosstab KPI glyphs and conditional colours', () => {
  it('shows shape glyphs mapped through shapePalette and enlarges KPI values', () => {
    const sheet = makeSheet();
    addShapePill(sheet);
    sheet.marks.shapePalette = {
      A: 'triangle-up',
      B: 'circle',
    };
    sheet.marks.sizeValue = 0.8;
    const result = makeResult([
      ['East', 10, 'A', null],
      ['West', 20, 'B', null],
    ]);

    render(<Crosstab sheet={sheet} result={result} />);

    const glyphs = screen.getAllByTestId('xt-glyph');
    expect(glyphs.map((glyph) => glyph.textContent?.trim())).toEqual([
      '▲',
      '●',
    ]);
    expect(screen.getAllByTestId('xt-cell')[0]?.textContent).toContain('▲10');

    const value = screen.getByText('10');
    expect(value.style.fontSize).toBe('28px');
    expect(value.style.fontWeight).toBe('bold');
  });

  it('cycles default glyphs in first-seen shape member order', () => {
    const sheet = makeSheet();
    addShapePill(sheet);
    const result = makeResult([
      ['A', 10, 'one', null],
      ['B', 20, 'two', null],
      ['C', 30, 'three', null],
      ['D', 40, 'four', null],
      ['E', 50, 'five', null],
      ['F', 60, 'six', null],
    ]);

    render(<Crosstab sheet={sheet} result={result} />);

    const glyphs = screen.getAllByTestId('xt-glyph');
    expect(glyphs).toHaveLength(6);
    expect(glyphs.map((glyph) => glyph.textContent?.trim())).toEqual([
      '●',
      '■',
      '▲',
      '▼',
      '◆',
      '●',
    ]);
  });

  it('quantises a stepped palette into at most the requested colour bands', () => {
    const sheet = makeColorSheet({
      type: 'stepped',
      low: '#000000',
      high: '#ffffff',
      steps: 3,
    });
    const result = makeResult([
      ['A', 10, null, 0],
      ['B', 20, null, 20],
      ['C', 30, null, 40],
      ['D', 40, null, 60],
      ['E', 50, null, 80],
      ['F', 60, null, 100],
    ]);

    render(<Crosstab sheet={sheet} result={result} />);

    const backgrounds = cellBackgrounds();
    expect(backgrounds).toHaveLength(6);
    expect(backgrounds.every((color) => color.length > 0)).toBe(true);
    expect(new Set(backgrounds).size).toBeLessThanOrEqual(3);
    expect(new Set(backgrounds).size).toBeGreaterThan(1);
  });

  it('reverses the low and high colours when reverse is set', () => {
    const palette: PaletteSpec = {
      type: 'sequential',
      low: '#000000',
      high: '#ffffff',
    };
    const result = makeResult([
      ['A', 10, null, 0],
      ['B', 20, null, 100],
    ]);
    const { rerender } = render(
      <Crosstab sheet={makeColorSheet(palette)} result={result} />,
    );

    const forward = cellBackgrounds();
    expect(forward[0]).toBe(cssColor('#000000'));
    expect(forward[1]).toBe(cssColor('#ffffff'));

    rerender(
      <Crosstab
        sheet={makeColorSheet({ ...palette, reverse: true })}
        result={result}
      />,
    );

    const reversed = cellBackgrounds();
    expect(reversed[0]).toBe(forward[1]);
    expect(reversed[1]).toBe(forward[0]);
  });

  it('uses user palette min and max instead of the data extent', () => {
    const sheet = makeColorSheet({
      type: 'sequential',
      low: '#000000',
      high: '#ffffff',
      min: 0,
      max: 200,
    });
    const result = makeResult([
      ['A', 10, null, 100],
      ['B', 20, null, 150],
    ]);

    render(<Crosstab sheet={sheet} result={result} />);

    const backgrounds = cellBackgrounds();
    expect(backgrounds[0]).toBe(
      cssColor(rampColor(['#000000', '#ffffff'], 0.5)),
    );
    expect(backgrounds[1]).toBe(
      cssColor(rampColor(['#000000', '#ffffff'], 0.75)),
    );
  });
});
