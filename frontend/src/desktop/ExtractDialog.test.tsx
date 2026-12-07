// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtractDialog } from './ExtractDialog';

const LIST_URL = '/api/desktop/extract/list';
const STATUS_URL = '/api/desktop/status';
const CREATE_URL = '/api/desktop/extract/create';
const REFRESH_URL = '/api/desktop/extract/refresh-all';
const OFFLINE_URL = '/api/desktop/offline';
const OFFLINE_BANNER =
  'Working offline: extracts built from files refresh, extracts from connections are skipped';

const sampleRows = [
  {
    id: 'live-1', name: 'Orders', kind: 'live', rows: 1200,
    sourceType: 'connection', canRefreshOffline: false, lastRefreshed: null,
  },
  {
    id: 'extract-file', name: 'Sales extract', kind: 'extract', rows: 800,
    sourceType: 'file', canRefreshOffline: true,
    lastRefreshed: '2026-01-02T03:04:05Z',
  },
  {
    id: 'extract-connection', name: 'Warehouse extract', kind: 'extract', rows: 50,
    sourceType: 'connection', canRefreshOffline: false, lastRefreshed: null,
  },
  {
    id: 'live-file', name: 'Local file', kind: 'live', rows: 12,
    sourceType: 'file', canRefreshOffline: true, lastRefreshed: null,
  },
];

interface ApiOptions {
  offline?: boolean;
  rows?: unknown;
  refreshAll?: (ids: string[] | null) => unknown;
  createResponse?: { status: number; payload: unknown };
}

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(payload),
  } as unknown as Response;
}

function requestBody(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

function installApi(options: ApiOptions = {}): void {
  const currentRows = options.rows ?? sampleRows;
  let currentOffline = options.offline ?? false;

  fetchMock.mockImplementation((input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';

    if (method === 'GET' && url === LIST_URL) {
      return Promise.resolve(jsonResponse(currentRows));
    }
    if (method === 'GET' && url === STATUS_URL) {
      return Promise.resolve(jsonResponse({ offline: currentOffline }));
    }
    if (method === 'POST' && url === OFFLINE_URL) {
      currentOffline = requestBody(init).offline === true;
      return Promise.resolve(jsonResponse({ offline: currentOffline }));
    }
    if (method === 'POST' && url === CREATE_URL) {
      if (options.createResponse) {
        return Promise.resolve(jsonResponse(
          options.createResponse.payload,
          options.createResponse.status,
        ));
      }
      return Promise.resolve(jsonResponse({ id: 'new-extract' }));
    }
    if (method === 'POST' && url === REFRESH_URL) {
      const rawIds = requestBody(init).ids;
      const ids = Array.isArray(rawIds)
        ? rawIds.filter((value): value is string => typeof value === 'string')
        : null;
      if (options.refreshAll) {
        return Promise.resolve(jsonResponse(options.refreshAll(ids)));
      }
      const targets = ids ?? ['extract-file', 'extract-connection'];
      return Promise.resolve(jsonResponse({
        results: targets.map((target) => ({
          id: target,
          status: 'ok',
          message: `Refreshed ${target}`,
        })),
      }));
    }
    return Promise.resolve(jsonResponse({ detail: `Unexpected ${method} ${url}` }, 500));
  });
}

function callsTo(url: string, method = 'GET'): unknown[][] {
  return fetchMock.mock.calls.filter((call) => {
    const init = call[1] as RequestInit | undefined;
    return String(call[0]) === url && (init?.method ?? 'GET') === method;
  });
}

function rowFor(name: string): HTMLTableRowElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`No table row for ${name}`);
  return row;
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ExtractDialog', () => {
  it('renders nothing and does not load while closed', () => {
    const { container } = render(
      <ExtractDialog open={false} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads data sources and status and renders the table actions', async () => {
    installApi();
    render(<ExtractDialog open onClose={vi.fn()} />);

    expect(await screen.findByRole('dialog', { name: 'Extracts' })).toBeTruthy();
    expect(await screen.findByText('Orders')).toBeTruthy();
    expect(screen.getByText('1200')).toBeTruthy();
    expect(screen.getAllByText('Live').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Extract').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-01-02T03:04:05Z')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Create extract' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Refresh' })).toHaveLength(2);
    expect(within(rowFor('Local file')).queryByRole('button')).toBeNull();
    expect(callsTo(LIST_URL)).toHaveLength(1);
    expect(callsTo(STATUS_URL)).toHaveLength(1);
  });

  it('closes from the Close button and Escape', async () => {
    installApi();
    const onClose = vi.fn();
    render(<ExtractDialog open onClose={onClose} />);
    await screen.findByText('Orders');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows the offline banner, disables creation, and saves offline changes', async () => {
    installApi({ offline: true });
    render(<ExtractDialog open onClose={vi.fn()} />);

    expect(await screen.findByText(OFFLINE_BANNER)).toBeTruthy();
    const createButton = within(rowFor('Orders')).getByRole(
      'button',
      { name: 'Create extract' },
    ) as HTMLButtonElement;
    expect(createButton.disabled).toBe(true);
    const checkbox = screen.getByRole(
      'checkbox',
      { name: 'Work offline' },
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    await waitFor(() => expect(callsTo(OFFLINE_URL, 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(OFFLINE_URL, 'POST')[0][1] as RequestInit)).toEqual({
      offline: false,
    });
    await waitFor(() => {
      expect(screen.queryByText(OFFLINE_BANNER)).toBeNull();
      expect(createButton.disabled).toBe(false);
    });
    await waitFor(() => expect(callsTo(LIST_URL)).toHaveLength(2));
  });

  it('creates an extract, shows its result, and reloads the list', async () => {
    installApi();
    render(<ExtractDialog open onClose={vi.fn()} />);
    await screen.findByText('Orders');

    fireEvent.click(within(rowFor('Orders')).getByRole('button', { name: 'Create extract' }));
    await waitFor(() => expect(callsTo(CREATE_URL, 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(CREATE_URL, 'POST')[0][1] as RequestInit)).toEqual({
      datasourceId: 'live-1',
    });
    await waitFor(() => {
      expect(within(rowFor('Orders')).getByText('ok: Extract created.')).toBeTruthy();
    });
    await waitFor(() => expect(callsTo(LIST_URL)).toHaveLength(2));
  });

  it('refreshes one extract with its id and shows the returned message', async () => {
    installApi();
    render(<ExtractDialog open onClose={vi.fn()} />);
    await screen.findByText('Sales extract');

    fireEvent.click(within(rowFor('Sales extract')).getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(callsTo(REFRESH_URL, 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(REFRESH_URL, 'POST')[0][1] as RequestInit)).toEqual({
      ids: ['extract-file'],
    });
    await waitFor(() => {
      expect(
        within(rowFor('Sales extract')).getByText('ok: Refreshed extract-file'),
      ).toBeTruthy();
    });
    await waitFor(() => expect(callsTo(LIST_URL)).toHaveLength(2));
  });

  it('refreshes all extracts and displays skipped and error results per row', async () => {
    installApi({
      refreshAll: (ids) => {
        if (ids) return { results: [] };
        return {
          results: [
            { id: 'extract-file', status: 'error', message: 'Parquet missing' },
            {
              id: 'extract-connection',
              status: 'skipped-offline',
              message: 'Connection is offline',
            },
          ],
        };
      },
    });
    render(<ExtractDialog open onClose={vi.fn()} />);
    await screen.findByText('Orders');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh all extracts' }));
    await waitFor(() => {
      expect(
        within(rowFor('Sales extract')).getByText('error: Parquet missing'),
      ).toBeTruthy();
      expect(
        within(rowFor('Warehouse extract')).getByText('skipped: Connection is offline'),
      ).toBeTruthy();
    });
    expect(requestBody(callsTo(REFRESH_URL, 'POST')[0][1] as RequestInit)).toEqual({});
    await waitFor(() => expect(callsTo(LIST_URL)).toHaveLength(2));
  });

  it('shows an action failure on the affected row and still reloads', async () => {
    installApi({ createResponse: { status: 503, payload: { detail: 'offline' } } });
    render(<ExtractDialog open onClose={vi.fn()} />);
    await screen.findByText('Orders');

    fireEvent.click(within(rowFor('Orders')).getByRole('button', { name: 'Create extract' }));
    await waitFor(() => {
      expect(within(rowFor('Orders')).getByText('error: offline')).toBeTruthy();
    });
    await waitFor(() => expect(callsTo(LIST_URL)).toHaveLength(2));
  });
});
