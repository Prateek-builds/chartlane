// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CatalogPage from './CatalogPage';
import type { CatalogResult } from './types';

const fetchMock = vi.fn();

const tableHit: CatalogResult = {
  type: 'table',
  id: 'table:ds-1:SALES.ORDERS',
  name: 'SALES.ORDERS',
  parent: { id: 'datasource:ds-1', name: 'Sales warehouse' },
  detail: 'PostgreSQL',
  usedBy: 2,
};

const sheetHit: CatalogResult = {
  type: 'sheet',
  id: 'sheet:11:Overview',
  name: 'Overview',
  parent: { id: 'workbook:11', name: 'Revenue' },
  detail: 'Sheet',
  usedBy: 1,
};

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

async function advanceTimers(milliseconds: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
    await Promise.resolve();
  });
}

function changeQuery(value: string): void {
  fireEvent.change(screen.getByTestId('catalog-search-input'), {
    target: { value },
  });
}

describe('CatalogPage', () => {
  beforeEach(() => {
    vi.useRealTimers();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('debounces search requests and sends the web client credentials', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
    render(<CatalogPage />);

    changeQuery('s');
    await advanceTimers(250);
    expect(fetchMock).not.toHaveBeenCalled();

    changeQuery('sales');
    await advanceTimers(249);
    expect(fetchMock).not.toHaveBeenCalled();

    await advanceTimers(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/catalog/search?q=sales&limit=50');
    expect(options).toMatchObject({
      method: 'GET',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });

    await advanceTimers(0);
  });

  it('renders search results with type, parent and report usage', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: [tableHit] }));
    render(<CatalogPage />);

    changeQuery('orders');

    expect(await screen.findByText('SALES.ORDERS')).toBeInTheDocument();
    const row = screen.getByTestId('catalog-result');
    expect(row).toHaveTextContent('table');
    expect(row).toHaveTextContent('Sales warehouse');
    expect(row).toHaveTextContent('PostgreSQL');
    expect(row).toHaveTextContent('used by 2 reports');
  });

  it('adds the selected type to subsequent search requests', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
    render(<CatalogPage />);

    changeQuery('sales');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('catalog-type-table'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/catalog/search?q=sales&type=table&limit=50',
    );
    expect(screen.getByTestId('catalog-type-table')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('loads usage reports and upstream lineage when a table row is selected', async () => {
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);

      if (url.startsWith('/api/catalog/search')) {
        return Promise.resolve(jsonResponse({ results: [tableHit] }));
      }
      if (url.startsWith('/api/catalog/usage')) {
        return Promise.resolve(
          jsonResponse({
            reports: [
              {
                workbook: { id: 11, name: 'Revenue' },
                sheets: ['Overview', 'Details'],
                dashboards: ['Executive'],
              },
            ],
          }),
        );
      }
      if (url.startsWith('/api/catalog/lineage')) {
        return Promise.resolve(
          jsonResponse({
            node: {
              id: tableHit.id,
              kind: 'table',
              name: tableHit.name,
            },
            nodes: [
              {
                id: 'datasource:ds-1',
                kind: 'datasource',
                name: 'Sales warehouse',
              },
            ],
            edges: [],
          }),
        );
      }

      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    render(<CatalogPage />);
    changeQuery('orders');

    fireEvent.click(await screen.findByTestId('catalog-result'));

    const usedBy = await screen.findByTestId('catalog-used-by');
    expect(within(usedBy).getByText('Revenue')).toBeInTheDocument();
    expect(within(usedBy).getByText('Overview')).toBeInTheDocument();
    expect(within(usedBy).getByText('Details')).toBeInTheDocument();
    expect(within(usedBy).getByText('Executive')).toBeInTheDocument();

    expect(screen.getByTestId('catalog-built-from')).toHaveTextContent(
      'Data sources',
    );
    expect(screen.getByTestId('catalog-built-from')).toHaveTextContent(
      'Sales warehouse',
    );
    expect(
      fetchMock.mock.calls.some(
        ([url]) => url === '/api/catalog/usage?table=SALES.ORDERS',
      ),
    ).toBe(true);
  });

  it('uses downstream workbook lineage for non-usage result types', async () => {
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);

      if (url.startsWith('/api/catalog/search')) {
        return Promise.resolve(jsonResponse({ results: [sheetHit] }));
      }
      if (url.startsWith('/api/catalog/lineage')) {
        const downstream = url.includes('direction=downstream');
        return Promise.resolve(
          jsonResponse({
            node: {
              id: sheetHit.id,
              kind: 'sheet',
              name: sheetHit.name,
            },
            nodes: downstream
              ? [
                  { id: 'workbook:11', kind: 'workbook', name: 'Revenue' },
                  { id: 'sheet:11:Other', kind: 'sheet', name: 'Other' },
                ]
              : [
                  {
                    id: 'table:ds-1:SALES.ORDERS',
                    kind: 'table',
                    name: 'SALES.ORDERS',
                  },
                ],
            edges: [],
          }),
        );
      }

      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    render(<CatalogPage />);
    changeQuery('overview');

    fireEvent.click(await screen.findByTestId('catalog-result'));

    const usedBy = await screen.findByTestId('catalog-used-by');
    expect(within(usedBy).getByText('Revenue')).toBeInTheDocument();
    expect(within(usedBy).queryByText('Other')).not.toBeInTheDocument();
    expect(screen.getByTestId('catalog-built-from')).toHaveTextContent('Tables');
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).startsWith('/api/catalog/usage'),
      ),
    ).toBe(false);
  });

  it('shows the server detail when searching fails', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ detail: 'Catalogue is temporarily unavailable' }, 500),
    );
    render(<CatalogPage />);

    changeQuery('broken');

    const error = await screen.findByTestId('catalog-search-error');
    expect(error).toHaveTextContent('Search failed');
    expect(error).toHaveTextContent('Catalogue is temporarily unavailable');
    expect(screen.queryByTestId('catalog-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('catalog-results')).not.toBeInTheDocument();
  });
});
