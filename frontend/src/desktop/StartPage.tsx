// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';

export interface StartPageProps {
  onClose: () => void;
}

type ConnectorKind =
  | 'excel'
  | 'text'
  | 'parquet'
  | 'chartlane-server'
  | 'exasol'
  | 'trino'
  | 'mysql'
  | 'postgres';

interface Connector {
  label: string;
  kind: ConnectorKind;
  glyph: string;
}

interface DataSourceItem {
  id: string;
  name: string;
  kind: string | null;
  rows: number | null;
}

interface RecentItem {
  name: string;
  path: string;
}

interface MenuDetail {
  action: string;
  kind?: ConnectorKind;
  id?: string;
}

const FILE_CONNECTORS: Connector[] = [
  { label: 'Microsoft Excel', kind: 'excel', glyph: '▦' },
  { label: 'Text file', kind: 'text', glyph: '≡' },
  { label: 'Parquet file', kind: 'parquet', glyph: '▤' },
];

const SERVER_CONNECTORS: Connector[] = [
  { label: 'ChartLane Server...', kind: 'chartlane-server', glyph: '▣' },
  { label: 'Exasol', kind: 'exasol', glyph: '▥' },
  { label: 'Trino', kind: 'trino', glyph: '▥' },
  { label: 'MySQL', kind: 'mysql', glyph: '▥' },
  { label: 'PostgreSQL', kind: 'postgres', glyph: '▥' },
];

const pageStyle: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 1000, overflow: 'auto',
  background: 'var(--bg-canvas, var(--panel, #ffffff))',
  color: 'var(--text-strong, var(--text, #333333))',
  fontFamily: 'var(--font-ui, Arial), Arial, Helvetica, sans-serif',
  fontSize: 12, lineHeight: 1.25,
};
const headerStyle: CSSProperties = {
  minHeight: 64, boxSizing: 'border-box', padding: '14px 28px',
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  borderBottom: '1px solid var(--border-card, var(--border, #d4d4d4))',
  background: 'var(--bg-card, #fafafa)',
};
const brandStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12 };
const columnsStyle: CSSProperties = {
  maxWidth: 1240, margin: '0 auto', padding: '30px 36px 48px',
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: 38, alignItems: 'start',
};
const columnHeadingStyle: CSSProperties = {
  margin: '0 0 20px', fontSize: 24, lineHeight: 1.15, fontWeight: 400,
};
const sectionHeadingStyle: CSSProperties = {
  margin: '22px 0 8px', fontSize: 13, fontWeight: 700,
  color: 'var(--text-body, var(--text, #4b4848))',
};
const connectorStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '6px 4px',
  display: 'flex', alignItems: 'center', gap: 10, border: 0, borderRadius: 2,
  background: 'transparent', color: 'var(--link, var(--accent, #196085))',
  font: 'inherit', fontSize: 13, textAlign: 'left', cursor: 'pointer',
};
const glyphStyle: CSSProperties = {
  width: 18, color: 'var(--text-muted, var(--muted, #666666))',
  fontSize: 16, textAlign: 'center', flex: '0 0 auto',
};
const listStyle: CSSProperties = {
  listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8,
};
const cardButtonStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: 12,
  display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
  border: '1px solid var(--border-card, var(--border, #d4d4d4))',
  borderRadius: 2, background: 'var(--bg-card, #fafafa)', color: 'inherit',
  font: 'inherit', cursor: 'pointer',
};
const linkStyle: CSSProperties = {
  display: 'block', padding: '5px 0', border: 0, background: 'transparent',
  color: 'var(--link, var(--accent, #196085))', font: 'inherit',
  fontSize: 13, textAlign: 'left', cursor: 'pointer',
};
const mutedStyle: CSSProperties = {
  margin: '6px 0', color: 'var(--text-muted, var(--muted, #666666))',
  fontSize: 11,
};
const closeStyle: CSSProperties = {
  width: 30, height: 30, padding: 0, border: '1px solid transparent',
  borderRadius: 2, background: 'transparent',
  color: 'var(--text-muted, var(--muted, #666666))',
  font: 'inherit', fontSize: 24, lineHeight: 1, cursor: 'pointer',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function readList(payload: unknown, keys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of [...keys, 'items', 'data']) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || path;
}

function foldPath(path: string): string {
  if (path.length <= 58) return path;
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length < 3) return path;
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/';
  const drive = /^[A-Za-z]:[\\/]/.test(path) ? path.slice(0, 2) : '';
  const prefix = drive
    ? `${drive}${separator}`
    : path.startsWith('/') || path.startsWith('\\') ? separator : '';
  return `${prefix}…${separator}${parts.slice(-2).join(separator)}`;
}

function parseDataSources(payload: unknown): DataSourceItem[] {
  return readList(payload, ['datasources', 'dataSources']).reduce<DataSourceItem[]>(
    (items, entry) => {
      const record = asRecord(entry);
      if (!record) return items;
      const name = text(record.name) ?? text(record.id);
      if (!name) return items;
      items.push({
        id: text(record.id) ?? name,
        name,
        kind: text(record.kind),
        rows: typeof record.rows === 'number' && Number.isFinite(record.rows)
          ? record.rows
          : null,
      });
      return items;
    },
    [],
  );
}

function parseRecents(payload: unknown): RecentItem[] {
  return readList(payload, ['recents']).reduce<RecentItem[]>((items, entry) => {
    const record = asRecord(entry);
    const path = record ? text(record.path) : null;
    if (!record || !path) return items;
    items.push({ path, name: text(record.name) ?? baseName(path) });
    return items;
  }, []);
}

function parseSamples(payload: unknown): string[] {
  return readList(payload, ['workbooks', 'samples']).reduce<string[]>((names, entry) => {
    const record = asRecord(entry);
    const name = text(entry) ?? (record ? text(record.name) ?? text(record.title) : null);
    if (name) names.push(name);
    return names;
  }, []);
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

export function StartPage({ onClose }: StartPageProps): ReactElement {
  const id = useId();
  const [sources, setSources] = useState<DataSourceItem[]>([]);
  const [recents, setRecents] = useState<RecentItem[]>([]);
  const [samples, setSamples] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const urls = ['/api/datasources', '/api/desktop/recents', '/api/workbooks'];
    const requests = urls.map(async (url): Promise<unknown | null> => {
      try {
        return await fetchJson(url, controller.signal);
      } catch {
        return null;
      }
    });
    void Promise.all(requests).then(([sourcePayload, recentPayload, samplePayload]) => {
      if (!active) return;
      setSources(parseDataSources(sourcePayload));
      setRecents(parseRecents(recentPayload));
      setSamples(parseSamples(samplePayload));
      setLoadError(
        sourcePayload === null || recentPayload === null || samplePayload === null,
      );
      setLoading(false);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function emitAndClose(detail: MenuDetail): void {
    window.dispatchEvent(new CustomEvent<MenuDetail>('chartlane:menu', { detail }));
    onClose();
  }

  function renderConnectors(connectors: Connector[]): ReactElement[] {
    return connectors.map((connector) => (
      <button
        key={connector.kind}
        type="button"
        style={connectorStyle}
        onClick={() => emitAndClose({ action: 'data:new', kind: connector.kind })}
      >
        <span aria-hidden="true" style={glyphStyle}>{connector.glyph}</span>
        <span>{connector.label}</span>
      </button>
    ));
  }

  return (
    <div
      className="desktop-start-page"
      style={pageStyle}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-busy={loading}
    >
      <header style={headerStyle}>
        <div style={brandStyle}>
          <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
            <rect x="3" y="17" width="5" height="11" rx="1" fill="#4e79a7" />
            <rect x="11" y="10" width="5" height="18" rx="1" fill="#76b7b2" />
            <rect x="19" y="4" width="5" height="24" rx="1" fill="#f28e2b" />
            <path d="M3 7h25" stroke="#666666" strokeWidth="1.5" />
          </svg>
          <h1 id={`${id}-title`} style={{ margin: 0, fontSize: 27, fontWeight: 400 }}>
            ChartLane <span style={{ color: 'var(--text-muted, #666666)' }}>Start</span>
          </h1>
        </div>
        <button type="button" aria-label="Close start page" style={closeStyle} onClick={onClose}>
          ×
        </button>
      </header>

      <main style={columnsStyle}>
        <section aria-labelledby={`${id}-connect`}>
          <h2 id={`${id}-connect`} style={columnHeadingStyle}>Connect</h2>
          <h3 style={{ ...sectionHeadingStyle, marginTop: 0 }}>To a File</h3>
          {renderConnectors(FILE_CONNECTORS)}
          <button
            type="button"
            style={connectorStyle}
            title="Choose another supported file"
            onClick={() => emitAndClose({ action: 'data:new' })}
          >
            <span aria-hidden="true" style={glyphStyle}>⋯</span>
            <span>More files...</span>
          </button>

          <h3 style={sectionHeadingStyle}>To a Server</h3>
          {renderConnectors(SERVER_CONNECTORS)}

          <h3 style={sectionHeadingStyle}>Saved Data Sources</h3>
          {sources.length > 0 ? (
            <ul style={listStyle}>
              {sources.map((source) => (
                <li key={source.id}>
                  <button
                    type="button"
                    style={cardButtonStyle}
                    onClick={() => emitAndClose({ action: 'data:open', id: source.id })}
                  >
                    <span aria-hidden="true" style={glyphStyle}>▥</span>
                    <span>
                      <span style={{ display: 'block', fontSize: 13 }}>{source.name}</span>
                      {(source.kind || source.rows !== null) && (
                        <span style={{ ...mutedStyle, display: 'block', marginBottom: 0 }}>
                          {[
                            source.kind,
                            source.rows === null ? null : `${source.rows.toLocaleString()} rows`,
                          ].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p style={mutedStyle}>{loading ? 'Loading…' : 'No saved data sources.'}</p>
          )}
        </section>

        <section aria-labelledby={`${id}-open`} style={{ minWidth: 0 }}>
          <h2 id={`${id}-open`} style={columnHeadingStyle}>Open</h2>
          <button type="button" style={linkStyle} onClick={() => emitAndClose({ action: 'file:open' })}>
            Open a workbook...
          </button>
          <button
            type="button"
            style={linkStyle}
            onClick={() => emitAndClose({ action: 'file:import-tableau' })}
          >
            Open Tableau workbook...
          </button>
          <h3 style={sectionHeadingStyle}>Recent workbooks</h3>
          {loadError && (
            <p role="alert" style={{ ...mutedStyle, color: 'var(--danger, #b60a1c)' }}>
              Some start page content could not be loaded.
            </p>
          )}
          {recents.length > 0 ? (
            <ul style={listStyle}>
              {recents.map((recent) => (
                <li key={recent.path}>
                  <button
                    type="button"
                    style={cardButtonStyle}
                    onClick={() => emitAndClose({ action: `file:open-recent:${recent.path}` })}
                  >
                    <span aria-hidden="true" style={{ ...glyphStyle, fontSize: 24 }}>▦</span>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14, marginBottom: 4 }}>
                        {recent.name}
                      </span>
                      <span
                        title={recent.path}
                        style={{ ...mutedStyle, display: 'block', margin: 0, overflowWrap: 'anywhere' }}
                      >
                        {foldPath(recent.path)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p aria-live="polite" style={mutedStyle}>
              {loading ? 'Loading…' : 'No recent workbooks.'}
            </p>
          )}
        </section>

        <section aria-labelledby={`${id}-samples`}>
          <h2 id={`${id}-samples`} style={columnHeadingStyle}>Sample workbooks</h2>
          {samples.length > 0 ? (
            <ul style={listStyle}>
              {samples.map((name, index) => (
                <li key={`${name}-${index}`}>
                  <button
                    type="button"
                    style={cardButtonStyle}
                    onClick={() => emitAndClose({ action: `file:open-name:${name}` })}
                  >
                    <span aria-hidden="true" style={{ ...glyphStyle, fontSize: 24 }}>▥</span>
                    <span style={{ fontSize: 13 }}>{name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p style={mutedStyle}>{loading ? 'Loading…' : 'No sample workbooks.'}</p>
          )}
        </section>
      </main>
    </div>
  );
}
