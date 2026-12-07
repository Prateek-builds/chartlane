// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setServerWorkbookId } from '../../api';
import { Canvas } from '../../components/Canvas';
import type { Workbook } from '../../types';
import { serverApi } from '../serverApi';
import { RenderPage } from './RenderPage';

vi.mock('../serverApi', () => ({
  serverApi: {
    getContent: vi.fn(),
  },
}));

vi.mock('../../api', () => ({
  setServerWorkbookId: vi.fn(),
  setCredentialsPrompter: vi.fn(),
}));

vi.mock('../../components/Canvas', () => ({
  Canvas: vi.fn(({ sheetName }: { sheetName: string }) => (
    <div data-testid="canvas" data-sheet-name={sheetName} />
  )),
}));

vi.mock('../../store', () => ({
  useStore: {
    getState: vi.fn(() => ({ setWorkbook: vi.fn() })),
    setState: vi.fn(),
  },
}));

vi.mock('../components/Toast', () => ({
  useToast: vi.fn(() => null),
}));

const getContent = vi.mocked(serverApi.getContent);
const canvasMock = vi.mocked(Canvas);

function workbookWithSalesSheet(): Workbook {
  return {
    sheets: { Sales: {} },
    dashboards: {},
  } as unknown as Workbook;
}

function lastCanvasProps() {
  const calls = canvasMock.mock.calls;
  return calls.length > 0 ? calls[calls.length - 1]?.[0] : undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  getContent.mockReset();
});

afterEach(cleanup);

describe('RenderPage', () => {
  it('loads the requested sheet and marks the render root ready', async () => {
    getContent.mockResolvedValue(workbookWithSalesSheet());

    render(<RenderPage workbookId={7} view="Sales" />);

    const root = screen.getByTestId('render-root');
    await waitFor(() =>
      expect(root).toHaveAttribute('data-render-ready', 'true'),
    );

    expect(getContent).toHaveBeenCalledWith(7);
    expect(setServerWorkbookId).toHaveBeenCalledWith(7);
    expect(screen.getByTestId('canvas')).toHaveAttribute(
      'data-sheet-name',
      'Sales',
    );
    expect(root).not.toHaveAttribute('data-render-error');
    expect(root).toHaveAttribute('aria-busy', 'false');
  });

  it('marks an unknown view as a render error', async () => {
    getContent.mockResolvedValue(workbookWithSalesSheet());
    const message = 'View "Missing" was not found in this workbook.';

    render(<RenderPage workbookId={7} view="Missing" />);

    const root = screen.getByTestId('render-root');
    await waitFor(() =>
      expect(root).toHaveAttribute('data-render-error', message),
    );

    expect(root).toHaveAttribute('data-render-ready', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument();
  });

  it('marks a failed content request as a render error', async () => {
    getContent.mockRejectedValue(new Error('Content request failed'));

    render(<RenderPage workbookId={7} view="Sales" />);

    const root = screen.getByTestId('render-root');
    await waitFor(() =>
      expect(root).toHaveAttribute(
        'data-render-error',
        'Content request failed',
      ),
    );

    expect(root).toHaveAttribute('data-render-ready', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Content request failed',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument();
  });

  it('passes parsed quick filters to the sheet Canvas', async () => {
    getContent.mockResolvedValue(workbookWithSalesSheet());
    const filters = JSON.stringify([
      { field: 'Region', values: ['East', 'West'], exclude: false },
    ]);

    render(<RenderPage workbookId={7} view="Sales" filters={filters} />);

    // React 19 supplies a second, undefined argument when invoking the mocked
    // function component, so assert on the props object itself.
    await waitFor(() =>
      expect(lastCanvasProps()).toEqual({
        sheetName: 'Sales',
        markCommands: true,
        extraFilters: [
          {
            field: {
              field: 'Region',
              agg: 'NONE',
              discrete: true,
              date: null,
              tableCalc: null,
              alias: null,
            },
            kind: 'categorical',
            context: false,
            values: ['East', 'West'],
            exclude: false,
            show: false,
          },
        ],
      }),
    );
  });

  it('ignores invalid quick-filter JSON', async () => {
    getContent.mockResolvedValue(workbookWithSalesSheet());

    render(
      <RenderPage workbookId={7} view="Sales" filters="{not-valid-json" />,
    );

    await waitFor(() =>
      expect(lastCanvasProps()).toEqual({
        sheetName: 'Sales',
        markCommands: true,
        extraFilters: [],
      }),
    );

    expect(screen.getByTestId('canvas')).toBeInTheDocument();
    expect(screen.getByTestId('render-root')).not.toHaveAttribute(
      'data-render-error',
    );
  });
});
