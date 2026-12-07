// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useStore } from '../store';
import type { Workbook } from '../types';
import { installDesktopBridge } from './bridge';
import { OpenFromServerDialog } from './OpenFromServerDialog';
import { DesktopExtras } from './DesktopExtras';
import { PublishDialog } from './PublishDialog';
import type { PublishKind } from './PublishDialog';
import { SignInDialog, signOut } from './SignInDialog';

type ServerAction =
  | 'server:publish-workbook'
  | 'server:publish-datasource'
  | 'server:open'
  | 'server:browse';

interface ServerInfo {
  url: string;
  user: string;
}

interface PublishState {
  kind: PublishKind;
  workbook: Workbook;
  defaultName: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  if (isRecord(error) && typeof error.message === 'string' && error.message) {
    return error.message;
  }
  return 'Desktop operation failed';
}

async function readServerStatus(): Promise<ServerInfo | null> {
  try {
    const response = await fetch('/api/desktop/status', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    const body: unknown = await response.json();
    if (!response.ok || !isRecord(body) || !isRecord(body.server)) return null;
    const url = typeof body.server.url === 'string' ? body.server.url : '';
    const user = typeof body.server.user === 'string' ? body.server.user : '';
    return url || user ? { url, user } : null;
  } catch {
    return null;
  }
}

function serverHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0] || url;
  }
}

function safeJson(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    const text = JSON.stringify(
      value,
      (_key, item: unknown) => {
        if (typeof item === 'bigint') return `${item}n`;
        if (typeof item === 'object' && item !== null) {
          if (seen.has(item)) return '[Circular]';
          seen.add(item);
        }
        return item;
      },
      2,
    );
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

const overlayStyle: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 1100, display: 'flex',
  alignItems: 'center', justifyContent: 'center', padding: 20,
  background: 'rgba(15, 23, 42, 0.45)',
};

const reportDialogStyle: CSSProperties = {
  width: 'min(720px, 100%)', maxHeight: '85vh', overflow: 'auto', padding: 20,
  border: '1px solid var(--border, #d7dce2)', borderRadius: 8,
  background: 'var(--panel, #fff)', color: 'var(--text, #1f2937)',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.25)',
};

const preStyle: CSSProperties = {
  margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
};

function ReportValue({ value }: { value: unknown }): ReactElement {
  if (!Array.isArray(value)) return <pre style={preStyle}>{safeJson(value)}</pre>;
  return (
    <div>
      <span>{value.length} {value.length === 1 ? 'item' : 'items'}</span>
      {value.length > 0 && (
        <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
          {value.map((item, index) => (
            <li key={index}><pre style={preStyle}>{safeJson(item)}</pre></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DesktopHost(): ReactElement {
  const [server, setServer] = useState<ServerInfo | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [publish, setPublish] = useState<PublishState | null>(null);
  const [openServer, setOpenServer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const serverRef = useRef<ServerInfo | null>(null);
  const statusReadyRef = useRef(false);
  const pendingRef = useRef<ServerAction | null>(null);
  const mountedRef = useRef(true);

  function openAction(action: ServerAction): void {
    if (action === 'server:open' || action === 'server:browse') {
      setOpenServer(true);
      return;
    }
    const workbook = useStore.getState().workbook;
    setPublish({
      kind: action === 'server:publish-workbook' ? 'workbooks' : 'datasources',
      workbook,
      defaultName: workbook.name,
    });
  }

  async function refreshStatus(): Promise<void> {
    statusReadyRef.current = false;
    const info = await readServerStatus();
    serverRef.current = info;
    statusReadyRef.current = true;
    if (!mountedRef.current) return;
    setServer(info);
    const pending = pendingRef.current;
    if (!pending) return;
    if (info) {
      pendingRef.current = null;
      setSignInOpen(false);
      openAction(pending);
    } else {
      setSignInOpen(true);
    }
  }

  function requestAction(action: ServerAction): void {
    if (serverRef.current) {
      openAction(action);
      return;
    }
    pendingRef.current = action;
    if (statusReadyRef.current) setSignInOpen(true);
  }

  useEffect(() => {
    mountedRef.current = true;
    void refreshStatus();

    const onMenu = (event: Event): void => {
      const action = (event as CustomEvent<{ action?: unknown }>).detail?.action;
      if (typeof action !== 'string') return;
      if (action === 'server:signin') {
        pendingRef.current = null;
        setSignInOpen(true);
        return;
      }
      if (action === 'server:signout') {
        void (async () => {
          try {
            await signOut();
            serverRef.current = null;
            statusReadyRef.current = true;
            window.dispatchEvent(new CustomEvent('chartlane:server-changed'));
            if (mountedRef.current) {
              setServer(null);
              setToast('Signed out of ChartLane Server.');
            }
          } catch (cause: unknown) {
            if (mountedRef.current) setError(errorText(cause));
          }
        })();
        return;
      }
      if (
        action === 'server:publish-workbook' ||
        action === 'server:publish-datasource' ||
        action === 'server:open' ||
        action === 'server:browse'
      ) {
        requestAction(action);
      }
    };
    const onError = (event: Event): void => {
      const detail = (event as CustomEvent<{ message?: unknown }>).detail;
      setError(errorText(detail?.message));
    };
    const onReport = (event: Event): void => {
      const value = (event as CustomEvent<{ report?: unknown }>).detail?.report;
      setReport(isRecord(value) ? value : { value });
    };

    window.addEventListener('chartlane:menu', onMenu);
    window.addEventListener('chartlane:desktop-error', onError);
    window.addEventListener('chartlane:import-report', onReport);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('chartlane:menu', onMenu);
      window.removeEventListener('chartlane:desktop-error', onError);
      window.removeEventListener('chartlane:import-report', onReport);
    };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const counts = report && isRecord(report.counts)
    ? Object.entries(report.counts)
    : [];
  const reportEntries = report
    ? Object.entries(report).filter(([key]) => key !== 'counts')
    : [];
  const identity = server
    ? server.user && server.url
      ? `${server.user}@${serverHost(server.url)}`
      : server.user || serverHost(server.url)
    : '';

  return (
    <>
      <DesktopExtras />
      {error && (
        <div
          role="alert"
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, zIndex: 2000,
            display: 'flex', justifyContent: 'space-between', gap: 12,
            padding: '10px 16px', background: 'var(--danger, #b91c1c)', color: '#fff',
          }}
        >
          <span>{error}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => setError(null)}>×</button>
        </div>
      )}

      <SignInDialog
        open={signInOpen}
        onClose={() => {
          pendingRef.current = null;
          setSignInOpen(false);
        }}
        onSignedIn={() => {
          const action = pendingRef.current;
          pendingRef.current = null;
          setSignInOpen(false);
          if (action) openAction(action);
          window.dispatchEvent(new CustomEvent('chartlane:server-changed'));
          void refreshStatus();
        }}
      />
      <PublishDialog
        open={publish !== null}
        onClose={() => setPublish(null)}
        kind={publish?.kind ?? 'workbooks'}
        workbook={publish?.workbook}
        defaultName={publish?.defaultName ?? ''}
        onPublished={() => setToast('Published successfully.')}
      />
      <OpenFromServerDialog
        open={openServer}
        onClose={() => setOpenServer(false)}
        onOpened={(item) => {
          if (item.kind === 'workbooks') {
            useStore.getState().setWorkbook(item.content as Workbook);
          }
          setOpenServer(false);
        }}
      />

      {report && (
        <div className="modal-backdrop dialog-backdrop" style={overlayStyle}>
          <section
            className="modal dialog"
            style={reportDialogStyle}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chartlane-import-report-title"
          >
            <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <h2 id="chartlane-import-report-title" style={{ margin: 0 }}>Import conversion report</h2>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label="Close conversion report"
                onClick={() => setReport(null)}
              >
                ×
              </button>
            </header>
            {counts.length > 0 && (
              <section>
                <h3>Counts</h3>
                <ul>
                  {counts.map(([key, value]) => (
                    <li key={key}>{key}: {safeJson(value)}</li>
                  ))}
                </ul>
              </section>
            )}
            <dl>
              {reportEntries.map(([key, value]) => (
                <div key={key} style={{ marginTop: 14 }}>
                  <dt style={{ fontWeight: 600 }}>{key}</dt>
                  <dd style={{ margin: '6px 0 0' }}><ReportValue value={value} /></dd>
                </div>
              ))}
            </dl>
            {counts.length === 0 && reportEntries.length === 0 && <p>No conversion details.</p>}
          </section>
        </div>
      )}

      {server && (
        <div
          style={{
            position: 'fixed', left: 12, bottom: 12, zIndex: 900,
            padding: '4px 9px', border: '1px solid var(--border, #d7dce2)',
            borderRadius: 4, background: 'var(--panel, #fff)',
            color: 'var(--muted, #64748b)', fontSize: 12, pointerEvents: 'none',
          }}
        >
          Server: {identity}
        </div>
      )}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed', right: 16, bottom: 16, zIndex: 1200,
            padding: '10px 14px', border: '1px solid var(--border, #d7dce2)',
            borderRadius: 6, background: 'var(--panel, #fff)',
            color: 'var(--text, #1f2937)', boxShadow: '0 8px 24px rgba(15,23,42,.2)',
          }}
        >
          {toast}
        </div>
      )}
    </>
  );
}

export function installDesktop(): () => void {
  const desktopWindow = window as Window & { chartlaneDesktop?: unknown };
  if (!desktopWindow.chartlaneDesktop) return () => {};

  const uninstallBridge = installDesktopBridge();
  const host = document.createElement('div');
  host.id = 'chartlane-desktop-host';
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(<DesktopHost />);
  let installed = true;

  return () => {
    if (!installed) return;
    installed = false;
    root.unmount();
    uninstallBridge();
    host.remove();
  };
}
