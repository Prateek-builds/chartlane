// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { StoreApi } from 'zustand';
import type { ChartLaneDesktopBridge } from './bridgeTypes';
import { emptyWorkbook } from '../types';
import type { Workbook } from '../types';
import type { ChartLaneStore } from '../store';

export type FileStore = Pick<
  StoreApi<ChartLaneStore>,
  'getState' | 'setState' | 'subscribe'
>;

export interface FileActionDeps {
  store: FileStore;
  desktop: ChartLaneDesktopBridge;
  fetch: typeof fetch;
  emit: (name: string, detail: unknown) => void;
}

type ApiObject = Record<string, unknown>;

const TABLEAU_FILE = /\.(?:twb|twbx|tds|tdsx)$/i;
const PACKAGED_FILE = /\.chartlanex$/i;

function messageFor(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value;

  if (value && typeof value === 'object' && 'detail' in value) {
    const detail = (value as { detail?: unknown }).detail;
    if (typeof detail === 'string') return detail;
    if (detail !== undefined) {
      try {
        return JSON.stringify(detail) ?? fallback;
      } catch {
        return fallback;
      }
    }
  }

  return fallback;
}

function exceptionMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'Desktop request failed';
}

async function responseMessage(response: Response): Promise<string> {
  const fallback = response.status
    ? `Desktop request failed (${response.status})`
    : 'Desktop request failed';

  try {
    if (typeof response.text === 'function') {
      const text = await response.text();
      if (text) {
        try {
          return messageFor(JSON.parse(text) as unknown, text);
        } catch {
          return text;
        }
      }
    }
  } catch {
    // Some test responses and older fetch implementations only expose json().
  }

  try {
    const body: unknown = await response.json();
    return messageFor(body, fallback);
  } catch {
    return fallback;
  }
}

export function createFileActions(deps: FileActionDeps) {
  let current: string | null = null;

  const emitError = (message: string): void => {
    deps.emit('chartlane:desktop-error', { message });
  };

  const post = async (
    route: string,
    payload: unknown,
  ): Promise<ApiObject | null> => {
    try {
      const response = await deps.fetch(`/api/desktop${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        emitError(await responseMessage(response));
        return null;
      }

      const result: unknown = await response.json();
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        emitError('Invalid response from desktop backend');
        return null;
      }

      return result as ApiObject;
    } catch (error) {
      emitError(exceptionMessage(error));
      return null;
    }
  };

  const openDialog = async (kind: string): Promise<string | null> => {
    try {
      return await deps.desktop.openFileDialog(kind);
    } catch (error) {
      emitError(exceptionMessage(error));
      return null;
    }
  };

  const saveDialog = async (
    name: string,
    kind: string,
  ): Promise<string | null> => {
    try {
      return await deps.desktop.saveFileDialog(name, kind);
    } catch (error) {
      emitError(exceptionMessage(error));
      return null;
    }
  };

  const load = async (path: string, tableau: boolean): Promise<void> => {
    const result = await post(
      tableau ? '/tableau/open' : '/workbook/open',
      { path },
    );
    if (!result) return;

    const workbook = result.workbook;
    if (!workbook || typeof workbook !== 'object' || Array.isArray(workbook)) {
      emitError('Desktop backend returned no workbook');
      return;
    }

    deps.store.getState().setWorkbook(workbook as Workbook);

    if (tableau) {
      // A Tableau source is not a writable ChartLane workbook path.
      current = null;
      deps.emit('chartlane:import-report', { report: result.report });
      return;
    }

    const returnedPath = result.path;
    current = typeof returnedPath === 'string' && returnedPath
      ? returnedPath
      : path;

    const restored = result.restored;
    const packagedOpen = PACKAGED_FILE.test(path) || result.kind === 'chartlanex';
    if (packagedOpen && typeof restored === 'number' && restored > 0) {
      deps.emit('chartlane:desktop-notice', {
        message: `Restored ${restored} extract(s) from the packaged workbook`,
      });
    }
  };

  const saveTo = async (path: string, packaged: boolean): Promise<void> => {
    const workbook = deps.store.getState().workbook;
    const isPackaged = packaged || PACKAGED_FILE.test(path);
    const result = await post(
      isPackaged ? '/workbook/save-packaged' : '/workbook/save',
      { path, workbook },
    );
    if (!result) return;

    const returnedPath = result.path;
    current = typeof returnedPath === 'string' && returnedPath
      ? returnedPath
      : path;
    deps.store.setState({ saved: true });

    if (isPackaged) {
      const extractCount = typeof result.extractCount === 'number'
        ? result.extractCount
        : 0;
      deps.emit('chartlane:desktop-notice', {
        message: `Saved ${workbook.name} with ${extractCount} extract(s)`,
      });
    }
  };

  function workbookName(): string {
    return deps.store.getState().workbook.name;
  }

  function newWorkbook(): void {
    deps.store.getState().setWorkbook(emptyWorkbook('Untitled'));
    current = null;
  }

  async function open(): Promise<void> {
    const path = await openDialog('chartlane');
    if (path) await load(path, false);
  }

  async function openPath(path: string): Promise<void> {
    if (!path) return;
    await load(path, TABLEAU_FILE.test(path));
  }

  async function openRecent(path: string): Promise<void> {
    await openPath(path);
  }

  async function importTableau(): Promise<void> {
    const path = await openDialog('tableau');
    if (path) await openPath(path);
  }

  async function saveAs(): Promise<void> {
    const path = await saveDialog(workbookName(), 'chartlane');
    if (path) await saveTo(path, false);
  }

  async function save(): Promise<void> {
    if (current === null) {
      await saveAs();
      return;
    }
    await saveTo(current, false);
  }

  async function exportPackaged(): Promise<void> {
    const path = await saveDialog(workbookName(), 'chartlanex');
    if (path) await saveTo(path, true);
  }

  return {
    newWorkbook,
    open,
    openRecent,
    openPath,
    importTableau,
    save,
    saveAs,
    exportPackaged,
    currentPath: (): string | null => current,
    workbookName,
  };
}
