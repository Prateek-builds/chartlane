// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it, vi } from 'vitest';
import type { ChartLaneDesktopBridge } from './bridgeTypes';
import { createChartLaneStore } from '../store';
import { emptyWorkbook } from '../types';
import { createFileActions } from './bridgeFiles';

function reply(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    text: async () =>
      typeof body === 'string' ? body : JSON.stringify(body) ?? '',
  } as unknown as Response;
}

function makeHarness() {
  const store = createChartLaneStore();
  const events: Array<{ name: string; detail: unknown }> = [];
  const requests: Array<{ url: string; body: unknown }> = [];
  const replies: Array<Response | Error> = [];
  const openFileDialog = vi.fn(
    async (_kind: string): Promise<string | null> => null,
  );
  const saveFileDialog = vi.fn(
    async (_name: string, _kind: string): Promise<string | null> => null,
  );

  const desktop: ChartLaneDesktopBridge = {
    isDesktop: true,
    apiBase: '',
    onMenu: () => () => {},
    openFileDialog,
    saveFileDialog,
    setTitle: vi.fn(),
    setDirty: vi.fn(),
  };

  const fetchFake = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requests.push({
        url: String(input),
        body: typeof init?.body === 'string'
          ? JSON.parse(init.body) as unknown
          : init?.body,
      });
      const next = replies.shift();
      if (!next) throw new Error('unexpected fetch');
      if (next instanceof Error) throw next;
      return next;
    },
  );

  const actions = createFileActions({
    store,
    desktop,
    fetch: fetchFake as unknown as typeof fetch,
    emit: (name, detail) => {
      events.push({ name, detail });
    },
  });

  return {
    actions,
    store,
    desktop,
    events,
    requests,
    replies,
    openFileDialog,
    saveFileDialog,
  };
}

describe('desktop file actions', () => {
  it('creates an untitled workbook and clears the current path', async () => {
    const h = makeHarness();
    h.replies.push(reply({
      workbook: emptyWorkbook('Loaded'),
      path: '/tmp/loaded.chartlane',
    }));
    await h.actions.openPath('/tmp/loaded.chartlane');
    expect(h.actions.currentPath()).toBe('/tmp/loaded.chartlane');

    h.actions.newWorkbook();

    expect(h.actions.currentPath()).toBeNull();
    expect(h.store.getState().workbook).toEqual(emptyWorkbook('Untitled'));
  });

  it('opens a workbook through the chartlane dialog', async () => {
    const h = makeHarness();
    const workbook = emptyWorkbook('Sales');
    h.openFileDialog.mockResolvedValue('/tmp/sales.chartlane');
    h.replies.push(reply({ workbook, path: '/tmp/sales.chartlane' }));

    await h.actions.open();

    expect(h.openFileDialog).toHaveBeenCalledWith('chartlane');
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]?.url).toBe('/api/desktop/workbook/open');
    expect(h.requests[0]?.body).toEqual({ path: '/tmp/sales.chartlane' });
    expect(h.store.getState().workbook).toBe(workbook);
    expect(h.actions.currentPath()).toBe('/tmp/sales.chartlane');
  });

  it('routes Tableau paths to the importer and emits its report', async () => {
    const h = makeHarness();
    const workbook = emptyWorkbook('Imported');
    const report = { warnings: ['converted'] };
    h.replies.push(reply({ workbook, report }));

    await h.actions.openRecent('/tmp/source.TWBX');

    expect(h.requests[0]?.url).toBe('/api/desktop/tableau/open');
    expect(h.requests[0]?.body).toEqual({ path: '/tmp/source.TWBX' });
    expect(h.store.getState().workbook).toBe(workbook);
    expect(h.events).toEqual([
      { name: 'chartlane:import-report', detail: { report } },
    ]);
    expect(h.actions.currentPath()).toBeNull();
  });

  it('uses the Tableau dialog for imports', async () => {
    const h = makeHarness();
    h.openFileDialog.mockResolvedValue('/tmp/source.tds');
    h.replies.push(reply({
      workbook: emptyWorkbook('Imported datasource'),
      report: {},
    }));

    await h.actions.importTableau();

    expect(h.openFileDialog).toHaveBeenCalledWith('tableau');
    expect(h.requests[0]?.url).toBe('/api/desktop/tableau/open');
  });

  it('save without a path delegates to saveAs and marks the store saved', async () => {
    const h = makeHarness();
    const workbook = emptyWorkbook('Sales');
    h.store.getState().setWorkbook(workbook);
    h.store.setState({ saved: false });
    h.saveFileDialog.mockResolvedValue('/tmp/Sales.chartlane');
    h.replies.push(reply({ path: '/tmp/Sales.chartlane' }));

    await h.actions.save();

    expect(h.saveFileDialog).toHaveBeenCalledWith('Sales', 'chartlane');
    expect(h.requests[0]?.url).toBe('/api/desktop/workbook/save');
    expect(h.requests[0]?.body).toEqual({
      path: '/tmp/Sales.chartlane',
      workbook,
    });
    expect(h.actions.currentPath()).toBe('/tmp/Sales.chartlane');
    expect(h.store.getState().saved).toBe(true);
    expect(h.events).toHaveLength(0);
  });

  it('save reuses the existing path without another dialog', async () => {
    const h = makeHarness();
    h.saveFileDialog.mockResolvedValue('/tmp/book.chartlane');
    h.replies.push(reply({ path: '/tmp/book.chartlane' }));
    await h.actions.saveAs();

    h.store.setState({ saved: false });
    h.replies.push(reply({ path: '/tmp/book.chartlane' }));
    await h.actions.save();

    expect(h.saveFileDialog).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(2);
    expect(h.requests[1]?.url).toBe('/api/desktop/workbook/save');
    expect(h.requests[1]?.body).toMatchObject({ path: '/tmp/book.chartlane' });
    expect(h.store.getState().saved).toBe(true);
  });

  it('uses the packaged endpoint for saveAs and save with a chartlanex path', async () => {
    const h = makeHarness();
    const workbook = emptyWorkbook('Sales');
    h.store.getState().setWorkbook(workbook);
    h.saveFileDialog.mockResolvedValue('/tmp/Sales.chartlanex');
    h.replies.push(reply({
      path: '/tmp/Sales.chartlanex',
      extractCount: 1,
      bytes: 128,
    }));

    await h.actions.saveAs();

    expect(h.saveFileDialog).toHaveBeenCalledWith('Sales', 'chartlane');
    expect(h.requests[0]?.url).toBe('/api/desktop/workbook/save-packaged');
    expect(h.requests[0]?.body).toEqual({
      path: '/tmp/Sales.chartlanex',
      workbook,
    });
    expect(h.events).toEqual([
      {
        name: 'chartlane:desktop-notice',
        detail: { message: 'Saved Sales with 1 extract(s)' },
      },
    ]);

    h.store.setState({ saved: false });
    h.replies.push(reply({
      path: '/tmp/Sales.chartlanex',
      extractCount: 2,
      bytes: 256,
    }));
    await h.actions.save();

    expect(h.saveFileDialog).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(2);
    expect(h.requests[1]?.url).toBe('/api/desktop/workbook/save-packaged');
    expect(h.requests[1]?.body).toEqual({
      path: '/tmp/Sales.chartlanex',
      workbook,
    });
    expect(h.actions.currentPath()).toBe('/tmp/Sales.chartlanex');
    expect(h.store.getState().saved).toBe(true);
    expect(h.events[1]).toEqual({
      name: 'chartlane:desktop-notice',
      detail: { message: 'Saved Sales with 2 extract(s)' },
    });
  });

  it('exports a packaged workbook through the packaged endpoint', async () => {
    const h = makeHarness();
    const workbook = h.store.getState().workbook;
    h.saveFileDialog.mockResolvedValue('/tmp/book.chartlanex');
    h.replies.push(reply({
      path: '/tmp/book.chartlanex',
      extractCount: 2,
      bytes: 512,
    }));

    await h.actions.exportPackaged();

    expect(h.saveFileDialog).toHaveBeenCalledWith('Untitled', 'chartlanex');
    expect(h.requests[0]?.url).toBe('/api/desktop/workbook/save-packaged');
    expect(h.requests[0]?.body).toEqual({
      path: '/tmp/book.chartlanex',
      workbook,
    });
    expect(h.actions.currentPath()).toBe('/tmp/book.chartlanex');
    expect(h.store.getState().saved).toBe(true);
    expect(h.events).toEqual([
      {
        name: 'chartlane:desktop-notice',
        detail: { message: 'Saved Untitled with 2 extract(s)' },
      },
    ]);
  });

  it('reports extracts restored while opening a packaged workbook', async () => {
    const h = makeHarness();
    const workbook = emptyWorkbook('Packed');
    h.replies.push(reply({
      workbook,
      path: '/tmp/packed.chartlanex',
      kind: 'chartlanex',
      restored: 3,
    }));

    await h.actions.openPath('/tmp/packed.chartlanex');

    expect(h.requests[0]?.url).toBe('/api/desktop/workbook/open');
    expect(h.requests[0]?.body).toEqual({ path: '/tmp/packed.chartlanex' });
    expect(h.store.getState().workbook).toBe(workbook);
    expect(h.actions.currentPath()).toBe('/tmp/packed.chartlanex');
    expect(h.events).toEqual([
      {
        name: 'chartlane:desktop-notice',
        detail: {
          message: 'Restored 3 extract(s) from the packaged workbook',
        },
      },
    ]);
  });

  it('does not announce a packaged open when nothing was restored', async () => {
    const h = makeHarness();
    h.replies.push(reply({
      workbook: emptyWorkbook('Packed'),
      path: '/tmp/packed.chartlanex',
      kind: 'chartlanex',
      restored: 0,
    }));

    await h.actions.openPath('/tmp/packed.chartlanex');

    expect(h.events).toHaveLength(0);
  });

  it('reports API and network errors without throwing', async () => {
    const h = makeHarness();
    h.replies.push(reply({ detail: 'cannot open file' }, false, 400));

    await expect(h.actions.openPath('/tmp/bad.chartlane')).resolves.toBeUndefined();
    expect(h.events[0]).toEqual({
      name: 'chartlane:desktop-error',
      detail: { message: 'cannot open file' },
    });

    h.replies.push(new Error('offline'));
    await expect(h.actions.openPath('/tmp/offline.chartlane')).resolves.toBeUndefined();
    expect(h.events[1]).toEqual({
      name: 'chartlane:desktop-error',
      detail: { message: 'offline' },
    });
    expect(h.actions.currentPath()).toBeNull();
  });

  it('does nothing when either file dialog is cancelled', async () => {
    const h = makeHarness();

    await h.actions.open();
    await h.actions.importTableau();
    await h.actions.saveAs();
    await h.actions.exportPackaged();

    expect(h.requests).toHaveLength(0);
    expect(h.events).toHaveLength(0);
    expect(h.actions.currentPath()).toBeNull();
  });
});
