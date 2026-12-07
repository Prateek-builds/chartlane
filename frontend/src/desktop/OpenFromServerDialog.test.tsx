// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenFromServerDialog } from './OpenFromServerDialog';

const fetchMock = vi.fn();

const projects = [
  { id: 'p1', name: 'Sales' },
  { id: 'p2', name: 'Marketing' },
];

const workbookItem = {
  id: 'w1',
  name: 'Sales workbook',
  projectId: 'p1',
  project: 'Sales',
  owner: 'Lee',
  updated: '2025-01-01',
};

interface ApiMockOptions {
  projects?: unknown;
  items?: unknown;
  itemFactory?: (url: URL) => unknown;
  itemsOk?: boolean;
  open?: unknown;
  openOk?: boolean;
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

function mockApi(options: ApiMockOptions = {}): void {
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');

    if (url.pathname === '/api/desktop/server/projects') {
      return Promise.resolve(jsonResponse(options.projects ?? projects));
    }

    if (url.pathname === '/api/desktop/server/items') {
      const payload = options.itemFactory
        ? options.itemFactory(url)
        : options.items ?? [workbookItem];
      const ok = options.itemsOk !== false;
      return Promise.resolve(jsonResponse(payload, ok, ok ? 200 : 500));
    }

    if (url.pathname === '/api/desktop/server/open') {
      const ok = options.openOk !== false;
      const payload = options.open ?? { content: { opened: true } };
      return Promise.resolve(jsonResponse(payload, ok, ok ? 200 : 409));
    }

    return Promise.resolve(
      jsonResponse({ detail: 'Unexpected request' }, false, 404),
    );
  });
}

function renderDialog() {
  const onOpened = vi.fn();
  const onClose = vi.fn();
  render(
    <OpenFromServerDialog
      open
      onClose={onClose}
      onOpened={onOpened}
    />,
  );
  return { onOpened, onClose };
}

describe('OpenFromServerDialog', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders nothing and does not request data while closed', () => {
    const { container } = render(
      <OpenFromServerDialog
        open={false}
        onClose={vi.fn()}
        onOpened={vi.fn()}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads projects and items and sends project, search, and kind filters', async () => {
    mockApi({
      itemFactory: (url) => {
        if (url.searchParams.get('kind') === 'datasources') {
          return [
            {
              id: 'd1',
              name: 'Orders data',
              projectId: 'p1',
              project: 'Sales',
              owner: 'Ana',
              updated: '2025-02-03',
            },
          ];
        }
        return [workbookItem];
      },
    });
    renderDialog();

    expect(await screen.findByText('Sales workbook')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Sales' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Marketing' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Project'), {
      target: { value: 'p1' },
    });
    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'orders' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Data sources' }));

    expect(await screen.findByText('Orders data')).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByText('2025-02-03')).toBeTruthy();

    await waitFor(() => {
      const itemUrls = fetchMock.mock.calls
        .map((call) => String(call[0]))
        .filter((value) => value.includes('/api/desktop/server/items?'));
      const lastUrl = new URL(
        itemUrls[itemUrls.length - 1] ?? '',
        'http://localhost',
      );
      expect(lastUrl.searchParams.get('kind')).toBe('datasources');
      expect(lastUrl.searchParams.get('projectId')).toBe('p1');
      expect(lastUrl.searchParams.get('q')).toBe('orders');
    });
  });

  it('shows empty states for both item kinds', async () => {
    mockApi({ items: [] });
    renderDialog();

    expect(await screen.findByText('No workbooks found.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Data sources' }));
    expect(await screen.findByText('No data sources found.')).toBeTruthy();
  });

  it('shows an API error when items cannot be loaded', async () => {
    mockApi({
      items: { detail: 'Server unavailable' },
      itemsOk: false,
    });
    renderDialog();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load items');
    expect(alert.textContent).toContain('Server unavailable');
    expect(screen.queryByText('No workbooks found.')).toBeNull();
  });

  it('opens the selected item with the Open button', async () => {
    const content = { chartlane: '0.1', name: 'Sales workbook' };
    mockApi({ open: { name: 'Sales workbook', content } });
    const { onOpened, onClose } = renderDialog();

    expect(await screen.findByText('Sales workbook')).toBeTruthy();
    const openButton = screen.getByRole('button', {
      name: 'Open',
    }) as HTMLButtonElement;
    expect(openButton.disabled).toBe(true);

    fireEvent.click(screen.getByText('Sales workbook'));
    expect(openButton.disabled).toBe(false);
    fireEvent.click(openButton);

    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledWith({
        kind: 'workbooks',
        id: 'w1',
        name: 'Sales workbook',
        content,
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    const openCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith('/api/desktop/server/open'),
    );
    if (!openCall) throw new Error('Open request was not made');
    const init = openCall[1] as RequestInit | undefined;
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: 'workbooks',
      id: 'w1',
    });
  });

  it('opens an item on double-click', async () => {
    const content = { source: 'server' };
    mockApi({ open: { content } });
    const { onOpened, onClose } = renderDialog();

    expect(await screen.findByText('Sales workbook')).toBeTruthy();
    fireEvent.doubleClick(screen.getByText('Sales workbook'));

    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledWith({
        kind: 'workbooks',
        id: 'w1',
        name: 'Sales workbook',
        content,
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open and reports an open failure', async () => {
    mockApi({
      open: { detail: 'Open failed' },
      openOk: false,
    });
    const { onOpened, onClose } = renderDialog();

    expect(await screen.findByText('Sales workbook')).toBeTruthy();
    fireEvent.doubleClick(screen.getByText('Sales workbook'));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not open item');
    expect(alert.textContent).toContain('Open failed');
    expect(onOpened).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
