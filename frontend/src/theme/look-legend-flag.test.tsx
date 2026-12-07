// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, waitFor } from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import embed from 'vega-embed';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';
import { VegaView } from '../viz/VegaView';

vi.mock('vega-embed', () => ({ default: vi.fn() }));

const embedMock = vi.mocked(embed);

function fixture() {
  const sheet = emptySheet('ds');
  sheet.title = 'Sales by category and region';
  sheet.marks.color = {
    field: 'Region',
    agg: 'NONE',
    discrete: true,
  };

  const result: QueryResult = {
    columns: [
      {
        key: 'category',
        name: 'Category',
        field: 'Category',
        shelf: 'columns',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
      {
        key: 'sales',
        name: 'SUM(Sales)',
        field: 'Sales',
        shelf: 'rows',
        type: 'real',
        role: 'measure',
        discrete: false,
        agg: 'SUM',
      },
      {
        key: 'region',
        name: 'Region',
        field: 'Region',
        shelf: 'color',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
    ],
    rows: [
      ['A', 10, 'East'],
      ['B', 20, 'West'],
    ],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };

  return { sheet, result };
}

function viewMock() {
  return {
    finalize: vi.fn(),
    addEventListener: vi.fn(),
    signal: vi.fn(() => undefined),
  };
}

beforeEach(() => {
  embedMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('VegaView legend flag', () => {
  it('removes the colour legend when disabled and restores it by default', async () => {
    const { sheet, result } = fixture();
    const firstView = viewMock();
    const secondView = viewMock();
    embedMock
      .mockResolvedValueOnce({ view: firstView } as any)
      .mockResolvedValueOnce({ view: secondView } as any);

    const { rerender } = render(
      <VegaView
        sheet={sheet}
        result={result}
        width={320}
        height={200}
        showLegend={false}
      />,
    );

    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(1));
    const hiddenLegendSpec = embedMock.mock.calls[0][1] as any;
    expect(hiddenLegendSpec.encoding.color.legend).toBeNull();

    rerender(
      <VegaView
        sheet={sheet}
        result={result}
        width={320}
        height={200}
      />,
    );

    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(2));
    const defaultLegendSpec = embedMock.mock.calls[1][1] as any;
    const defaultLegend = defaultLegendSpec.encoding.color.legend as unknown;
    expect(defaultLegend).not.toBeNull();
    expect(typeof defaultLegend).toBe('object');
  });
});
