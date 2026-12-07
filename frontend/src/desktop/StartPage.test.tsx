// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartPage } from './StartPage';

let fetchMock: ReturnType<typeof vi.fn>;
let menuDetails: Array<Record<string, unknown>> = [];
let removeMenuListener: () => void = () => undefined;

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(payload),
  } as unknown as Response;
}

function mockApi(payloads: Record<string, unknown>): void {
  fetchMock.mockImplementation((input: unknown) => {
    const url = String(input);
    return Promise.resolve(jsonResponse(payloads[url] ?? []));
  });
}

function renderStartPage(): ReturnType<typeof vi.fn> {
  const onClose = vi.fn();
  render(<StartPage onClose={onClose} />);
  return onClose;
}

function clickText(label: string): void {
  const element = screen.getByText(label);
  const button = element.closest('button');
  if (!button) throw new Error(`No button contains ${label}`);
  fireEvent.click(button);
}

beforeEach(() => {
  fetchMock = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetchMock);
  menuDetails = [];
  const listener = (event: Event): void => {
    menuDetails.push((event as CustomEvent<Record<string, unknown>>).detail);
  };
  window.addEventListener('chartlane:menu', listener);
  removeMenuListener = () => window.removeEventListener('chartlane:menu', listener);
});

afterEach(() => {
  cleanup();
  removeMenuListener();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('StartPage connectors', () => {
  it.each([
    ['Microsoft Excel', 'excel'],
    ['Text file', 'text'],
    ['Parquet file', 'parquet'],
    ['ChartLane Server...', 'chartlane-server'],
    ['Exasol', 'exasol'],
    ['Trino', 'trino'],
    ['MySQL', 'mysql'],
    ['PostgreSQL', 'postgres'],
  ])('dispatches data:new for %s and then closes', (label, kind) => {
    const onClose = renderStartPage();

    clickText(label);

    expect(menuDetails).toEqual([{ action: 'data:new', kind }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens the generic file picker for More files', () => {
    const onClose = renderStartPage();

    clickText('More files...');

    expect(menuDetails).toEqual([{ action: 'data:new' }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('StartPage menu actions', () => {
  it('opens a recent workbook by its full path and displays a folded path', async () => {
    const path = '/home/analyst/Documents/department/workbooks/2026/Sales Analysis.chartlane';
    mockApi({
      '/api/desktop/recents': [
        { path, name: 'Sales Analysis', kind: 'chartlane', opened: '2026-11-22T10:00:00Z' },
      ],
    });
    const onClose = renderStartPage();

    await screen.findByText('Sales Analysis');
    const foldedPath = screen.getByTitle(path);
    expect(foldedPath.textContent).toContain('…');
    expect(foldedPath.textContent).not.toBe(path);

    clickText('Sales Analysis');

    expect(menuDetails).toEqual([{ action: `file:open-recent:${path}` }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens a sample workbook by name without making a PUT request', async () => {
    mockApi({ '/api/workbooks': [{ name: 'Sample - Superstore' }] });
    const onClose = renderStartPage();

    await screen.findByText('Sample - Superstore');
    clickText('Sample - Superstore');

    expect(menuDetails).toEqual([
      { action: 'file:open-name:Sample - Superstore' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit | undefined;
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  it('opens a saved data source by id', async () => {
    mockApi({
      '/api/datasources': [
        { id: 'ds-7', name: 'Orders', kind: 'extract', rows: 1200 },
      ],
    });
    const onClose = renderStartPage();

    await screen.findByText('Orders');
    clickText('Orders');

    expect(menuDetails).toEqual([{ action: 'data:open', id: 'ds-7' }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dispatches both workbook-open link actions', () => {
    const onClose = renderStartPage();

    clickText('Open a workbook...');
    clickText('Open Tableau workbook...');

    expect(menuDetails).toEqual([
      { action: 'file:open' },
      { action: 'file:import-tableau' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('StartPage closing', () => {
  it('closes on Escape and on the accessible close button', () => {
    const onClose = renderStartPage();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close start page' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(menuDetails).toEqual([]);
  });
});
