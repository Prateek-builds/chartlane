// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
import { VegaView } from './VegaView';
import { buildVegaSpec } from './vegaSpec';

vi.mock('vega-embed', () => ({ default: vi.fn() }));

const embedMock = vi.mocked(embed);

function fixture() {
  const sheet = emptySheet('ds');
  sheet.title = 'Sales by category';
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
    ],
    rows: [
      ['A', 10],
      ['B', 20],
    ],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
  return { sheet, result };
}

function viewMock(signalValue: unknown = undefined) {
  return {
    finalize: vi.fn(),
    addEventListener: vi.fn(),
    signal: vi.fn(() => signalValue),
  };
}

beforeEach(() => {
  embedMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('VegaView', () => {
  it('embeds the built spec and finalizes the view on unmount', async () => {
    const { sheet, result } = fixture();
    const view = viewMock();
    embedMock.mockResolvedValue({ view } as any);

    const { unmount } = render(
      <VegaView sheet={sheet} result={result} width={320} height={200} />,
    );
    const expected = buildVegaSpec(sheet, result, {
      width: 320,
      height: 200,
      selection: false,
    });

    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(1));
    expect(embedMock).toHaveBeenCalledWith(
      screen.getByTestId('vega-view'),
      expected,
      { actions: false, renderer: 'svg', tooltip: { formatTooltip: expect.any(Function) } },
    );

    unmount();
    await waitFor(() => expect(view.finalize).toHaveBeenCalledTimes(1));
  });

  it('re-embeds when the result changes and finalizes both views', async () => {
    const { sheet, result } = fixture();
    const first = viewMock();
    const second = viewMock();
    embedMock
      .mockResolvedValueOnce({ view: first } as any)
      .mockResolvedValueOnce({ view: second } as any);

    const { rerender, unmount } = render(
      <VegaView sheet={sheet} result={result} width={320} height={200} />,
    );
    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(1));

    const nextResult: QueryResult = { ...result, rows: [['C', 30]] };
    rerender(
      <VegaView
        sheet={sheet}
        result={nextResult}
        width={320}
        height={200}
      />,
    );

    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(2));
    expect(embedMock.mock.calls[1][1]).toEqual(
      buildVegaSpec(sheet, nextResult, {
        width: 320,
        height: 200,
        selection: false,
      }),
    );
    await waitFor(() => expect(first.finalize).toHaveBeenCalledTimes(1));

    unmount();
    await waitFor(() => expect(second.finalize).toHaveBeenCalledTimes(1));
  });

  it('forwards point-selection clicks and clears on background clicks', async () => {
    const { sheet, result } = fixture();
    const view = viewMock({ category: ['A'] });
    const onSelect = vi.fn();
    embedMock.mockResolvedValue({ view } as any);

    render(
      <VegaView
        sheet={sheet}
        result={result}
        width={320}
        height={200}
        onSelect={onSelect}
      />,
    );

    await waitFor(() =>
      expect(view.addEventListener).toHaveBeenCalledWith(
        'click',
        expect.any(Function),
      ),
    );
    const click = view.addEventListener.mock.calls.find(
      ([name]) => name === 'click',
    )?.[1] as ((event: unknown, item: unknown) => void) | undefined;
    expect(click).toBeDefined();

    click!({}, { datum: { category: 'A', sales: 10 } });
    expect(onSelect).toHaveBeenCalledWith({
      field: 'Category',
      values: ['A'],
    });

    view.signal.mockReturnValue({});
    click!({}, {});
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('finalizes a view that resolves after unmount', async () => {
    const { sheet, result } = fixture();
    const view = viewMock();
    let resolveEmbed!: (value: any) => void;
    const pending = new Promise<any>((resolve) => {
      resolveEmbed = resolve;
    });
    embedMock.mockReturnValue(pending);

    const { unmount } = render(
      <VegaView sheet={sheet} result={result} width={320} height={200} />,
    );
    await waitFor(() => expect(embedMock).toHaveBeenCalledTimes(1));

    unmount();
    expect(view.finalize).not.toHaveBeenCalled();
    resolveEmbed({ view });
    await waitFor(() => expect(view.finalize).toHaveBeenCalledTimes(1));
  });
});
