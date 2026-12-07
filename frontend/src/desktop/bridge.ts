// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { StoreApi } from 'zustand';
import { useStore } from '../store';
import type { ChartLaneStore } from '../store';
import { createFileActions } from './bridgeFiles';

export type DesktopStore = Pick<
  StoreApi<ChartLaneStore>,
  'getState' | 'subscribe'
>;

export interface DesktopBridgeState {
  recent: unknown[];
  signedIn: boolean;
  offline: boolean;
}

export interface DesktopBridge {
  onMenu(callback: (action: string) => void): () => void;
  setTitle(title: string): void;
  setDirty(dirty: boolean): void;
  setState?(state: DesktopBridgeState): void;
}

export interface DesktopFileActions {
  newWorkbook(): unknown;
  open(): unknown;
  openRecent(path: string): unknown;
  openPath(path: string): unknown;
  importTableau(): unknown;
  save(): unknown;
  saveAs(): unknown;
  exportPackaged(): unknown;
  currentPath(): string | null;
  workbookName(): string;
}

export interface DesktopBridgeDeps {
  store?: DesktopStore;
  desktop?: DesktopBridge;
  fetch?: typeof fetch;
  files?: DesktopFileActions;
}

let offline = false;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reportError(error: unknown): void {
  window.dispatchEvent(
    new CustomEvent('chartlane:desktop-error', {
      detail: { message: errorMessage(error) },
    }),
  );
}

async function run(action: () => unknown): Promise<void> {
  try {
    await action();
  } catch (error) {
    reportError(error);
  }
}

async function post(
  fetcher: typeof fetch,
  path: string,
  body: Record<string, unknown>,
): Promise<void> {
  const response = await fetcher(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (response.ok) return;

  let message = `Desktop API request failed (${response.status})`;
  try {
    const payload: unknown = await response.json();
    if (typeof payload === 'object' && payload !== null && 'detail' in payload) {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail) message = detail;
    }
  } catch {
    try {
      const text = await response.text();
      if (text) message = text;
    } catch {
      // Retain the HTTP status message when the body cannot be read.
    }
  }

  throw new Error(message);
}

function makeDefaultFiles(
  store: DesktopStore,
  desktop: DesktopBridge,
  fetcher: typeof fetch,
): DesktopFileActions {
  const factory = createFileActions as unknown as (
    ...args: unknown[]
  ) => DesktopFileActions;

  if (factory.length > 1) return factory(store, desktop, fetcher);
  return factory({ store, desktop, fetch: fetcher });
}

export function installDesktopBridge(
  deps: DesktopBridgeDeps = {},
): () => void {
  const store = deps.store ?? useStore;
  const desktop =
    deps.desktop ??
    (window as Window & { chartlaneDesktop?: DesktopBridge }).chartlaneDesktop;

  if (!desktop) return () => {};

  const fetcher = deps.fetch ?? window.fetch.bind(window);
  const files = deps.files ?? makeDefaultFiles(store, desktop, fetcher);

  const syncState = async (): Promise<void> => {
    try {
      const [recentsResponse, statusResponse] = await Promise.all([
        fetcher('/api/desktop/recents'),
        fetcher('/api/desktop/status'),
      ]);
      if (recentsResponse.ok === false || statusResponse.ok === false) return;

      const recentsPayload: unknown = await recentsResponse.json();
      const statusPayload: unknown = await statusResponse.json();
      if (!isRecord(statusPayload)) return;

      let recent: unknown[] = [];
      if (Array.isArray(recentsPayload)) {
        recent = recentsPayload;
      } else if (isRecord(recentsPayload)) {
        if (Array.isArray(recentsPayload.recent)) {
          recent = recentsPayload.recent;
        } else if (Array.isArray(recentsPayload.recents)) {
          recent = recentsPayload.recents;
        }
      }

      const status = statusPayload as {
        server: unknown;
        offline: boolean;
      };
      desktop.setState?.({
        recent,
        signedIn: status.server !== null,
        offline: status.offline,
      });
    } catch {
      // Desktop menu state synchronization is best-effort.
    }
  };

  const finishMenuAction = async (action: Promise<void>): Promise<void> => {
    try {
      await action;
    } finally {
      await syncState();
    }
  };

  const runMenuAction = (action: () => unknown): void => {
    void finishMenuAction(run(action));
  };

  const syncWindowState = (): void => {
    desktop.setTitle(files.workbookName());
    desktop.setDirty(!store.getState().saved);
  };

  syncWindowState();
  const unsubscribeStore = store.subscribe(syncWindowState);
  const onServerChanged = (): void => {
    void syncState();
  };
  window.addEventListener('chartlane:server-changed', onServerChanged);
  void syncState();

  const unsubscribeMenu = desktop.onMenu((action) => {
    if (action.startsWith('file:open-recent:')) {
      const path = action.slice('file:open-recent:'.length);
      runMenuAction(() => files.openRecent(path));
      return;
    }

    if (action.startsWith('file:open-path:')) {
      const path = action.slice('file:open-path:'.length);
      runMenuAction(() => files.openPath(path));
      return;
    }

    switch (action) {
      case 'file:new':
        runMenuAction(() => files.newWorkbook());
        return;
      case 'file:open':
        runMenuAction(() => files.open());
        return;
      case 'file:import-tableau':
        runMenuAction(() => files.importTableau());
        return;
      case 'file:save':
        runMenuAction(() => files.save());
        return;
      case 'file:save-as':
        runMenuAction(() => files.saveAs());
        return;
      case 'file:export-packaged':
        runMenuAction(() => files.exportPackaged());
        return;
      case 'data:offline': {
        offline = !offline;
        const value = offline;
        runMenuAction(() =>
          post(fetcher, '/api/desktop/offline', { offline: value }),
        );
        return;
      }
      case 'data:refresh': {
        const datasources = store.getState().workbook.datasources ?? [];
        const pending: Array<Promise<void>> = [];
        for (const datasource of datasources) {
          if (datasource.kind !== 'extract') continue;
          pending.push(
            run(() =>
              post(fetcher, '/api/desktop/extract/refresh', {
                datasourceId: datasource.id,
              }),
            ),
          );
        }
        void finishMenuAction(Promise.all(pending).then(() => {}));
        return;
      }
      default:
        runMenuAction(() => {
          window.dispatchEvent(
            new CustomEvent('chartlane:menu', { detail: { action } }),
          );
        });
    }
  });

  let installed = true;
  return () => {
    if (!installed) return;
    installed = false;
    window.removeEventListener('chartlane:server-changed', onServerChanged);
    unsubscribeMenu();
    unsubscribeStore();
  };
}
