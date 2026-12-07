// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { useStore } from '../store';
import type { Workbook } from '../types';
import { AboutDialog } from './AboutDialog';
import { ExtractDialog } from './ExtractDialog';
import { PreferencesDialog } from './PreferencesDialog';
import { StartPage } from './StartPage';

type DialogName = 'extract' | 'preferences' | 'about';

interface ToastMessage {
  message: string;
}

const OPEN_NAME_PREFIX = 'file:open-name:';

const toastStyle: CSSProperties = {
  position: 'fixed',
  right: 16,
  bottom: 16,
  zIndex: 1200,
  maxWidth: 'min(420px, calc(100vw - 32px))',
  padding: '10px 14px',
  border: '1px solid var(--border, #d7dce2)',
  borderRadius: 6,
  background: 'var(--panel, #fff)',
  color: 'var(--text, #1f2937)',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.2)',
  overflowWrap: 'anywhere',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorText(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  if (typeof cause === 'string' && cause) return cause;
  if (isRecord(cause) && typeof cause.message === 'string' && cause.message) {
    return cause.message;
  }
  return 'Unable to open workbook';
}

function workbookResponseError(response: Response, payload: unknown): string {
  if (isRecord(payload) && typeof payload.detail === 'string') {
    const detail = payload.detail.trim();
    if (detail) return detail;
  }
  return `Unable to open workbook (${response.status})`;
}

async function openNamedWorkbook(name: string): Promise<void> {
  try {
    const response = await fetch(
      `/api/workbooks/${encodeURIComponent(name)}`,
      {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      },
    );
    const payload = await readJson(response);
    if (!response.ok) {
      throw new Error(workbookResponseError(response, payload));
    }
    if (!isRecord(payload)) {
      throw new Error('The server returned an invalid workbook.');
    }
    useStore.getState().setWorkbook(payload as unknown as Workbook);
  } catch (cause: unknown) {
    window.dispatchEvent(
      new CustomEvent('chartlane:desktop-error', {
        detail: { message: errorText(cause) },
      }),
    );
  }
}

export function DesktopExtras(): ReactElement {
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [startPage, setStartPage] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const startDismissedRef = useRef(false);

  const closeDialog = useCallback(() => setDialog(null), []);
  const closeStartPage = useCallback(() => {
    startDismissedRef.current = true;
    setStartPage(false);
  }, []);

  useEffect(() => {
    let active = true;

    const onMenu = (event: Event): void => {
      const action = (event as CustomEvent<{ action?: unknown }>).detail?.action;
      if (typeof action !== 'string') return;

      if (action.startsWith('file:') || action.startsWith('data:new')) {
        closeStartPage();
      }

      if (action === 'data:extract' || action === 'data:refresh-dialog') {
        setDialog('extract');
        return;
      }
      if (action === 'app:preferences') {
        setDialog('preferences');
        return;
      }
      if (action === 'help:about') {
        setDialog('about');
        return;
      }
      if (action.startsWith(OPEN_NAME_PREFIX)) {
        void openNamedWorkbook(action.slice(OPEN_NAME_PREFIX.length));
      }
    };

    const onNotice = (event: Event): void => {
      const message = (event as CustomEvent<{ message?: unknown }>).detail?.message;
      if (typeof message !== 'string' || !message) return;
      // A new object also restarts the timeout for repeated identical messages.
      setToast({ message });
    };

    window.addEventListener('chartlane:menu', onMenu);
    window.addEventListener('chartlane:desktop-notice', onNotice);

    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.workbook !== previous.workbook) closeStartPage();
    });

    const loadStartPage = async (): Promise<void> => {
      try {
        const response = await fetch('/api/desktop/preferences', {
          headers: { Accept: 'application/json' },
          credentials: 'same-origin',
        });
        if (!response.ok) return;
        const payload = await readJson(response);
        if (
          active &&
          !startDismissedRef.current &&
          isRecord(payload) &&
          payload.openStartPage === true
        ) {
          setStartPage(true);
        }
      } catch {
        // Preferences are optional; a failed request skips the start page.
      }
    };

    const query = new URLSearchParams(window.location.search);
    if (!query.has('server') && !query.has('view')) {
      void loadStartPage();
    }

    return () => {
      active = false;
      window.removeEventListener('chartlane:menu', onMenu);
      window.removeEventListener('chartlane:desktop-notice', onNotice);
      unsubscribe();
    };
  }, [closeStartPage]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      {startPage && <StartPage onClose={closeStartPage} />}
      <ExtractDialog open={dialog === 'extract'} onClose={closeDialog} />
      <PreferencesDialog open={dialog === 'preferences'} onClose={closeDialog} />
      <AboutDialog open={dialog === 'about'} onClose={closeDialog} />
      {toast && (
        <div role="status" aria-live="polite" style={toastStyle}>
          {toast.message}
        </div>
      )}
    </>
  );
}
