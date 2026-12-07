// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';

export interface ExtractDialogProps {
  open: boolean;
  onClose: () => void;
}

type SourceType = 'file' | 'connection' | 'unknown';
type MessageStatus = 'ok' | 'skipped' | 'error';

interface ExtractRow {
  id: string;
  name: string;
  kind: 'live' | 'extract';
  rows: number | null;
  sourceType: SourceType;
  lastRefreshed: string | null;
}

interface RowMessage {
  status: MessageStatus;
  text: string;
}

const OFFLINE_BANNER =
  'Working offline: extracts built from files refresh, extracts from connections are skipped';

const overlayStyle: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 1000, display: 'flex',
  alignItems: 'center', justifyContent: 'center', padding: 16,
  background: 'rgba(15, 23, 42, 0.45)',
};
const dialogStyle: CSSProperties = {
  width: 'min(900px, 100%)', maxHeight: '90vh', overflowY: 'auto',
  boxSizing: 'border-box', padding: 20, borderRadius: 4,
  border: '1px solid var(--border, #d4d4d4)',
  background: 'var(--panel, #ffffff)', color: 'var(--text, #333333)',
  boxShadow: '0 4px 14px rgba(0, 0, 0, 0.3)', fontSize: 13,
};
const buttonStyle: CSSProperties = {
  minHeight: 26, padding: '4px 12px', borderRadius: 2,
  border: '1px solid var(--border, #d4d4d4)',
  background: 'var(--bg-card, #fafafa)', color: 'inherit',
  font: 'inherit', cursor: 'pointer',
};
const primaryButtonStyle: CSSProperties = {
  ...buttonStyle, border: '1px solid var(--accent, #4e79a7)',
  background: 'var(--accent, #4e79a7)',
  color: 'var(--accent-contrast, #ffffff)', fontWeight: 600,
};
const cellStyle: CSSProperties = {
  padding: '7px 10px', borderBottom: '1px solid var(--border, #ececec)',
  verticalAlign: 'top', whiteSpace: 'nowrap',
};
const headerCellStyle: CSSProperties = {
  ...cellStyle, textAlign: 'left', fontWeight: 400,
  color: 'var(--muted, #666666)', background: 'var(--bg-shelf, #f5f5f5)',
  borderBottom: '1px solid var(--border, #cbcbcb)',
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

async function request(
  path: string,
  fallback: string,
  init?: RequestInit,
): Promise<unknown> {
  const response = await fetch(path, init);
  const payload = await readJson(response);
  if (!response.ok) {
    const detail = isRecord(payload) && typeof payload.detail === 'string'
      ? payload.detail.trim()
      : '';
    throw new Error(detail || `${fallback} (${response.status})`);
  }
  return payload;
}

function post(path: string, body: unknown, fallback: string): Promise<unknown> {
  return request(path, fallback, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function parseRows(payload: unknown): ExtractRow[] {
  if (!Array.isArray(payload)) return [];
  const result: ExtractRow[] = [];
  for (const value of payload) {
    if (!isRecord(value) || typeof value.id !== 'string') continue;
    const sourceType: SourceType =
      value.sourceType === 'file' || value.sourceType === 'connection'
        ? value.sourceType
        : 'unknown';
    result.push({
      id: value.id,
      name: typeof value.name === 'string' ? value.name : value.id,
      kind: value.kind === 'extract' ? 'extract' : 'live',
      rows: typeof value.rows === 'number' ? value.rows : null,
      sourceType,
      lastRefreshed:
        typeof value.lastRefreshed === 'string' ? value.lastRefreshed : null,
    });
  }
  return result;
}

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function refreshUpdates(payload: unknown): Record<string, RowMessage> {
  const updates: Record<string, RowMessage> = {};
  if (!isRecord(payload) || !Array.isArray(payload.results)) return updates;
  for (const value of payload.results) {
    if (!isRecord(value) || typeof value.id !== 'string') continue;
    const rawStatus = typeof value.status === 'string' ? value.status : 'error';
    const status: MessageStatus = rawStatus === 'ok'
      ? 'ok'
      : rawStatus.startsWith('skipped') ? 'skipped' : 'error';
    const fallback = status === 'ok'
      ? 'Refreshed.'
      : status === 'skipped' ? 'Skipped.' : 'Refresh failed.';
    updates[value.id] = {
      status,
      text: typeof value.message === 'string' && value.message.trim()
        ? value.message
        : fallback,
    };
  }
  return updates;
}

export function ExtractDialog({
  open,
  onClose,
}: ExtractDialogProps): ReactElement | null {
  const id = useId();
  const [rows, setRows] = useState<ExtractRow[]>([]);
  const [offline, setOffline] = useState(false);
  const [messages, setMessages] = useState<Record<string, RowMessage>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setRows([]);
    setMessages({});
    setOffline(false);
    setError(null);
    setLoading(true);
    const load = async (): Promise<void> => {
      try {
        const [listPayload, statusPayload] = await Promise.all([
          request('/api/desktop/extract/list', 'Unable to load extracts'),
          request('/api/desktop/status', 'Unable to load desktop status'),
        ]);
        if (!active) return;
        setRows(parseRows(listPayload));
        setOffline(isRecord(statusPayload) && statusPayload.offline === true);
      } catch (cause: unknown) {
        if (active) setError(errorText(cause, 'Unable to load extracts'));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [open]);

  async function reloadList(): Promise<void> {
    try {
      const payload = await request(
        '/api/desktop/extract/list',
        'Unable to reload extracts',
      );
      setRows(parseRows(payload));
    } catch (cause: unknown) {
      setError(errorText(cause, 'Unable to reload extracts'));
    }
  }

  async function createExtract(row: ExtractRow): Promise<void> {
    if (busy || offline) return;
    setBusy(`create:${row.id}`);
    setError(null);
    try {
      await post(
        '/api/desktop/extract/create',
        { datasourceId: row.id },
        'Unable to create extract',
      );
      setMessages((previous) => ({
        ...previous,
        [row.id]: { status: 'ok', text: 'Extract created.' },
      }));
    } catch (cause: unknown) {
      setMessages((previous) => ({
        ...previous,
        [row.id]: {
          status: 'error',
          text: errorText(cause, 'Unable to create extract'),
        },
      }));
    } finally {
      await reloadList();
      setBusy(null);
    }
  }

  async function refreshExtract(row: ExtractRow): Promise<void> {
    if (busy) return;
    setBusy(`refresh:${row.id}`);
    setError(null);
    try {
      const payload = await post(
        '/api/desktop/extract/refresh-all',
        { ids: [row.id] },
        'Unable to refresh extract',
      );
      const updates = refreshUpdates(payload);
      if (!updates[row.id]) {
        updates[row.id] = { status: 'ok', text: 'Refreshed.' };
      }
      setMessages((previous) => ({ ...previous, ...updates }));
    } catch (cause: unknown) {
      setMessages((previous) => ({
        ...previous,
        [row.id]: {
          status: 'error',
          text: errorText(cause, 'Unable to refresh extract'),
        },
      }));
    } finally {
      await reloadList();
      setBusy(null);
    }
  }

  async function refreshAll(): Promise<void> {
    if (busy) return;
    setBusy('refresh-all');
    setError(null);
    try {
      const payload = await post(
        '/api/desktop/extract/refresh-all',
        {},
        'Unable to refresh extracts',
      );
      setMessages((previous) => ({ ...previous, ...refreshUpdates(payload) }));
    } catch (cause: unknown) {
      setError(errorText(cause, 'Unable to refresh extracts'));
    } finally {
      await reloadList();
      setBusy(null);
    }
  }

  async function toggleOffline(next: boolean): Promise<void> {
    if (busy) return;
    setBusy('offline');
    setError(null);
    try {
      await post('/api/desktop/offline', { offline: next }, 'Unable to set offline mode');
      setOffline(next);
    } catch (cause: unknown) {
      setError(errorText(cause, 'Unable to set offline mode'));
    } finally {
      await reloadList();
      setBusy(null);
    }
  }

  if (!open) return null;
  const titleId = `${id}-title`;
  const disabled = busy !== null;

  return (
    <div className="desktop-extract-overlay" style={overlayStyle}>
      <section
        className="desktop-extract-dialog"
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={loading || disabled}
      >
        <h2 id={titleId} style={{ margin: '0 0 16px', fontSize: 20 }}>
          Extracts
        </h2>
        {offline && (
          <p
            role="status"
            style={{
              margin: '0 0 12px', padding: '8px 10px', fontSize: 12,
              border: '1px solid var(--border, #edc948)',
              background: 'var(--warning-bg, #fff8e1)',
            }}
          >
            {OFFLINE_BANNER}
          </p>
        )}
        {error && (
          <p role="alert" style={{ margin: '0 0 12px', color: 'var(--danger, #b60a1c)' }}>
            {error}
          </p>
        )}
        <div style={{ overflowX: 'auto' }}>
          <table
            aria-label="Data sources and extracts"
            style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
          >
            <thead>
              <tr>
                {['Name', 'Kind', 'Rows', 'Source', 'Last refreshed', 'Action'].map((label) => (
                  <th key={label} scope="col" style={headerCellStyle}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} style={cellStyle}><span role="status">Loading extracts…</span></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={6} style={cellStyle}>No data sources found.</td></tr>
              ) : rows.map((row) => {
                const message = messages[row.id];
                return (
                  <tr key={row.id}>
                    <td style={{ ...cellStyle, whiteSpace: 'normal' }}>{row.name}</td>
                    <td style={cellStyle}>{row.kind === 'extract' ? 'Extract' : 'Live'}</td>
                    <td style={cellStyle}>{row.rows === null ? '—' : String(row.rows)}</td>
                    <td style={cellStyle}>
                      {row.sourceType === 'file' ? 'File' : row.sourceType === 'connection' ? 'Connection' : 'Unknown'}
                    </td>
                    <td style={cellStyle}>{row.lastRefreshed ?? 'Never'}</td>
                    <td style={{ ...cellStyle, whiteSpace: 'normal', minWidth: 150 }}>
                      {row.kind === 'live' && row.sourceType === 'connection' && (
                        <button
                          type="button"
                          style={{ ...buttonStyle, opacity: disabled || offline ? 0.55 : 1 }}
                          disabled={disabled || offline}
                          title={offline ? 'Unavailable while working offline' : undefined}
                          onClick={() => void createExtract(row)}
                        >
                          {busy === `create:${row.id}` ? 'Creating…' : 'Create extract'}
                        </button>
                      )}
                      {row.kind === 'extract' && (
                        <button
                          type="button"
                          style={{ ...buttonStyle, opacity: disabled ? 0.55 : 1 }}
                          disabled={disabled}
                          onClick={() => void refreshExtract(row)}
                        >
                          {busy === `refresh:${row.id}` ? 'Refreshing…' : 'Refresh'}
                        </button>
                      )}
                      {message && (
                        <div
                          role={message.status === 'error' ? 'alert' : 'status'}
                          style={{
                            marginTop: 5, whiteSpace: 'normal', fontSize: 12,
                            color: message.status === 'error'
                              ? 'var(--danger, #b60a1c)'
                              : message.status === 'skipped'
                                ? 'var(--muted, #666666)' : 'var(--success, #309143)',
                          }}
                        >
                          {message.status}: {message.text}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <footer
          style={{
            display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 18,
            alignItems: 'center', justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
            <button
              type="button"
              style={{ ...primaryButtonStyle, opacity: disabled || loading ? 0.65 : 1 }}
              disabled={disabled || loading}
              onClick={() => void refreshAll()}
            >
              {busy === 'refresh-all' ? 'Refreshing…' : 'Refresh all extracts'}
            </button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <input
                type="checkbox"
                checked={offline}
                disabled={disabled || loading}
                onChange={(event) => void toggleOffline(event.target.checked)}
              />
              Work offline
            </label>
          </div>
          <button type="button" style={buttonStyle} onClick={onClose}>Close</button>
        </footer>
      </section>
    </div>
  );
}
