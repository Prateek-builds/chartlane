// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChartLaneStore } from '../store';
import { emptyWorkbook } from '../types';
import { installDesktopBridge } from './bridge';
import type { DesktopBridge } from './bridge';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function okResponse(body: unknown = {}): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response;
}

function makeFetch() {
  return vi.fn(
    async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      if (init?.method === 'POST') return okResponse();
      if (input === '/api/desktop/recents') {
        return okResponse({ recent: [] });
      }
      if (input === '/api/desktop/status') {
        return okResponse({ server: null, offline: false });
      }
      return okResponse();
    },
  );
}

function makeDesktop() {
  let callback: ((action: string) => void) | null = null;
  const menuUnsubscribe = vi.fn(() => {
    callback = null;
  });
  const onMenu = vi.fn((next: (action: string) => void) => {
    callback = next;
    return menuUnsubscribe;
  });
  const setTitle = vi.fn();
  const setDirty = vi.fn();
  const setState = vi.fn();
  const api: DesktopBridge = { onMenu, setTitle, setDirty, setState };

  return {
    api,
    setTitle,
    setDirty,
    setState,
    menuUnsubscribe,
    emit(action: string) {
      callback?.(action);
    },
  };
}

function makeFiles() {
  return {
    newWorkbook: vi.fn(),
    open: vi.fn(),
    openRecent: vi.fn((_path: string) => {}),
    openPath: vi.fn((_path: string) => {}),
    importTableau: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    exportPackaged: vi.fn(),
    currentPath: vi.fn(() => null),
    workbookName: vi.fn(() => 'Untitled'),
  };
}

function setup(fetcher: ReturnType<typeof makeFetch> = makeFetch()) {
  const store = createChartLaneStore();
  const desktop = makeDesktop();
  const files = makeFiles();
  const uninstall = installDesktopBridge({
    store,
    desktop: desktop.api,
    files,
    fetch: fetcher as unknown as typeof fetch,
  });
  cleanups.push(uninstall);

  return { store, desktop, files, fetcher, uninstall };
}

function captureEvents<T>(name: string): { details: T[] } {
  const details: T[] = [];
  const listener = (event: Event): void => {
    details.push((event as CustomEvent<T>).detail);
  };
  window.addEventListener(name, listener);
  cleanups.push(() => window.removeEventListener(name, listener));
  return { details };
}

describe('installDesktopBridge', () => {
  it('returns a noop when the desktop bridge is unavailable', () => {
    const target = window as Window & { chartlaneDesktop?: DesktopBridge };
    const previous = target.chartlaneDesktop;
    target.chartlaneDesktop = undefined;

    try {
      const uninstall = installDesktopBridge();
      expect(typeof uninstall).toBe('function');
      expect(() => uninstall()).not.toThrow();
    } finally {
      target.chartlaneDesktop = previous;
    }
  });

  it('synchronizes desktop state with the recents and server status', async () => {
    const recent = ['/tmp/one.chartlane', '/tmp/two.chartlane'];
    const fetcher = makeFetch();
    fetcher.mockImplementation(async (input: RequestInfo | URL) => {
      if (input === '/api/desktop/recents') return okResponse({ recent });
      if (input === '/api/desktop/status') {
        return okResponse({
          server: { url: 'https://chartlane.example.com', user: 'alice' },
          offline: true,
        });
      }
      return okResponse();
    });
    const { desktop } = setup(fetcher);
    await flush();

    expect(desktop.setState).toHaveBeenCalledWith({
      recent,
      signedIn: true,
      offline: true,
    });
  });

  it('routes all file menu actions, including paths containing colons', async () => {
    const { desktop, files } = setup();

    desktop.emit('file:new');
    desktop.emit('file:open');
    desktop.emit('file:open-recent:/tmp/a:b.chartlane');
    desktop.emit('file:open-path:/tmp/other.chartlanex');
    desktop.emit('file:import-tableau');
    desktop.emit('file:save');
    desktop.emit('file:save-as');
    desktop.emit('file:export-packaged');
    await flush();

    expect(files.newWorkbook).toHaveBeenCalledOnce();
    expect(files.open).toHaveBeenCalledOnce();
    expect(files.openRecent).toHaveBeenCalledWith('/tmp/a:b.chartlane');
    expect(files.openPath).toHaveBeenCalledWith('/tmp/other.chartlanex');
    expect(files.importTableau).toHaveBeenCalledOnce();
    expect(files.save).toHaveBeenCalledOnce();
    expect(files.saveAs).toHaveBeenCalledOnce();
    expect(files.exportPackaged).toHaveBeenCalledOnce();
  });

  it('re-dispatches non-file actions as chartlane:menu CustomEvents', () => {
    const { desktop } = setup();
    const events = captureEvents<{ action: string }>('chartlane:menu');
    const actions = [
      'data:new',
      'data:edit',
      'sheet:duplicate',
      'dash:new',
      'server:signin',
    ];

    for (const action of actions) desktop.emit(action);

    expect(events.details).toEqual(actions.map((action) => ({ action })));
  });

  it('toggles module offline state and posts each value', async () => {
    const { desktop, fetcher } = setup();

    desktop.emit('data:offline');
    desktop.emit('data:offline');
    await flush();

    const posts = fetcher.mock.calls.filter(
      (call) => call[1]?.method === 'POST',
    );
    expect(posts).toHaveLength(2);
    expect(posts.map((call) => call[0])).toEqual([
      '/api/desktop/offline',
      '/api/desktop/offline',
    ]);
    expect(
      posts.map((call) => JSON.parse(String(call[1]?.body))),
    ).toEqual([{ offline: true }, { offline: false }]);
    expect(posts[0]?.[1]?.method).toBe('POST');
    expect(posts[0]?.[1]?.headers).toEqual({
      'Content-Type': 'application/json',
    });
  });

  it('refreshes every extract datasource and ignores live datasources', async () => {
    const { store, desktop, fetcher } = setup();
    const workbook = emptyWorkbook('Extracts');
    workbook.datasources = [
      { id: 'extract-1', name: 'One', kind: 'extract' },
      { id: 'live-1', name: 'Live', kind: 'live' },
      { id: 'extract-2', name: 'Two', kind: 'extract' },
      { id: 'unspecified', name: 'Unspecified' },
    ];
    store.setState({ workbook });

    desktop.emit('data:refresh');
    await flush();

    const posts = fetcher.mock.calls.filter(
      (call) => call[1]?.method === 'POST',
    );
    expect(posts).toHaveLength(2);
    expect(posts.map((call) => call[0])).toEqual([
      '/api/desktop/extract/refresh',
      '/api/desktop/extract/refresh',
    ]);
    expect(
      posts.map((call) => JSON.parse(String(call[1]?.body))),
    ).toEqual([
      { datasourceId: 'extract-1' },
      { datasourceId: 'extract-2' },
    ]);
  });

  it('synchronizes title and dirty state and unsubscribes on uninstall', () => {
    const { store, desktop, files, uninstall } = setup();

    expect(desktop.setTitle).toHaveBeenCalledWith('Untitled');
    expect(desktop.setDirty).toHaveBeenLastCalledWith(false);

    files.workbookName.mockReturnValue('Renamed');
    store.setState({ saved: false });
    expect(desktop.setTitle).toHaveBeenLastCalledWith('Renamed');
    expect(desktop.setDirty).toHaveBeenLastCalledWith(true);

    store.setState({ saved: true });
    expect(desktop.setDirty).toHaveBeenLastCalledWith(false);

    const titleCalls = desktop.setTitle.mock.calls.length;
    const dirtyCalls = desktop.setDirty.mock.calls.length;
    uninstall();
    store.setState({ saved: false });
    desktop.emit('file:new');

    expect(desktop.setTitle).toHaveBeenCalledTimes(titleCalls);
    expect(desktop.setDirty).toHaveBeenCalledTimes(dirtyCalls);
    expect(desktop.menuUnsubscribe).toHaveBeenCalledOnce();
    expect(files.newWorkbook).not.toHaveBeenCalled();
  });

  it('reports HTTP and network API errors as chartlane:desktop-error', async () => {
    const { store, desktop, fetcher } = setup();
    const errors = captureEvents<{ message: string }>('chartlane:desktop-error');
    const workbook = emptyWorkbook('Errors');
    workbook.datasources = [
      { id: 'extract-1', name: 'Extract', kind: 'extract' },
    ];
    store.setState({ workbook });

    fetcher.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ detail: 'refresh failed' }),
      text: async () => '',
    } as unknown as Response);
    desktop.emit('data:refresh');
    await flush();

    fetcher.mockRejectedValueOnce(new Error('sidecar unavailable'));
    desktop.emit('data:refresh');
    await flush();

    expect(errors.details).toEqual([
      { message: 'refresh failed' },
      { message: 'sidecar unavailable' },
    ]);
  });
});
