// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

export type ServerItemKind = 'workbooks' | 'datasources';

export interface OpenedServerItem {
  kind: ServerItemKind;
  id: string;
  name: string;
  content: unknown;
}

export interface OpenFromServerDialogProps {
  open: boolean;
  onClose: () => void;
  onOpened: (item: OpenedServerItem) => void;
}

interface Project {
  id: string;
  name: string;
}

interface ServerItem {
  id: string;
  name: string;
  project: string;
  projectId: string;
  owner: string;
  updated: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const result = text(value);
    if (result) return result;
  }
  return '';
}

function payloadList(payload: unknown, key: string): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  const value = record?.[key] ?? record?.data;
  return Array.isArray(value) ? value : [];
}

function normalizeProjects(payload: unknown): Project[] {
  const projects: Project[] = [];
  for (const entry of payloadList(payload, 'projects')) {
    const record = asRecord(entry);
    if (!record) continue;
    const id = firstText(record.id, record.projectId);
    const name = firstText(record.name, record.title);
    if (!id && !name) continue;
    projects.push({ id: id || name, name: name || id });
  }
  return projects;
}

function normalizeItems(payload: unknown): ServerItem[] {
  const items: ServerItem[] = [];
  for (const entry of payloadList(payload, 'items')) {
    const record = asRecord(entry);
    if (!record) continue;
    const id = firstText(record.id, record.itemId);
    if (!id) continue;
    const projectRecord = asRecord(record.project);
    const ownerRecord = asRecord(record.owner);
    items.push({
      id,
      name: firstText(record.name, record.title) || 'Untitled',
      project: firstText(record.projectName, projectRecord?.name, record.project),
      projectId: firstText(record.projectId, projectRecord?.id),
      owner: firstText(
        record.ownerName,
        ownerRecord?.name,
        ownerRecord?.username,
        record.owner,
      ),
      updated: firstText(
        record.updated,
        record.updatedAt,
        record.updated_at,
        record.modified,
      ),
    });
  }
  return items;
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, init);
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // An empty response is handled below using the HTTP status.
  }
  if (!response.ok) {
    const detail = asRecord(payload)?.detail;
    const suffix = response.status ? ` (${response.status})` : '';
    const message =
      firstText(detail, payload) || `Request failed${suffix}`;
    throw new Error(message);
  }
  return payload;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function projectLabel(item: ServerItem, projects: Project[]): string {
  const key = item.projectId || item.project;
  return (
    projects.find((project) => project.id === key)?.name ||
    item.project ||
    key ||
    '—'
  );
}

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  background: 'rgba(15, 23, 42, 0.45)',
};

const dialogStyle: CSSProperties = {
  width: 'min(860px, 94vw)',
  maxHeight: '85vh',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  borderRadius: 8,
  border: '1px solid var(--border, #d5dbe3)',
  background: 'var(--panel, #fff)',
  color: 'var(--text, #1f2937)',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.25)',
};

const controlsStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 10,
  marginBottom: 14,
};

const cellStyle: CSSProperties = {
  padding: '8px 10px',
  borderBottom: '1px solid var(--border, #e2e6eb)',
  textAlign: 'left',
};

export function OpenFromServerDialog({
  open,
  onClose,
  onOpened,
}: OpenFromServerDialogProps) {
  const [kind, setKind] = useState<ServerItemKind>('workbooks');
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ServerItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setProjectsError(null);
    void (async () => {
      try {
        const payload = await requestJson('/api/desktop/server/projects', {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setProjects(normalizeProjects(payload));
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setProjectsError(`Could not load projects: ${errorMessage(error)}`);
        }
      }
    })();
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (!open) {
      setItems([]);
      setSelectedId(null);
      setLoadingItems(true);
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      kind,
      projectId,
      q: query.trim(),
    });
    setLoadingItems(true);
    setItemsError(null);
    setOpenError(null);
    setSelectedId(null);
    void (async () => {
      try {
        const payload = await requestJson(
          `/api/desktop/server/items?${params.toString()}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) setItems(normalizeItems(payload));
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setItemsError(`Could not load items: ${errorMessage(error)}`);
        }
      } finally {
        if (!controller.signal.aborted) setLoadingItems(false);
      }
    })();
    return () => controller.abort();
  }, [open, kind, projectId, query]);

  if (!open) return null;

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const visibleError = openError || itemsError || projectsError;

  const chooseKind = (next: ServerItemKind): void => {
    if (next !== kind) {
      setKind(next);
      setSelectedId(null);
      setOpenError(null);
    }
  };

  const openItem = async (item: ServerItem): Promise<void> => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setOpenError(null);
    try {
      const payload = await requestJson('/api/desktop/server/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id: item.id }),
      });
      const record = asRecord(payload);
      const content = record && 'content' in record ? record.content : payload;
      onOpened({
        kind,
        id: item.id,
        name: firstText(record?.name) || item.name,
        content,
      });
      onClose();
    } catch (error: unknown) {
      setOpenError(`Could not open item: ${errorMessage(error)}`);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  };

  return (
    <div className="modal-backdrop open-from-server-backdrop" style={overlayStyle}>
      <section
        className="modal-dialog open-from-server-dialog"
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="open-from-server-title"
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid var(--border, #e2e6eb)',
          }}
        >
          <h2 id="open-from-server-title" style={{ margin: 0, fontSize: 20 }}>
            Open from Server
          </h2>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Close"
            disabled={opening}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div style={{ padding: 20, overflow: 'auto' }}>
          <div style={controlsStyle}>
            <label>
              Project{' '}
              <select
                className="select"
                aria-label="Project"
                value={projectId}
                disabled={opening}
                onChange={(event) => setProjectId(event.target.value)}
              >
                <option value="">All projects</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: '1 1 220px' }}>
              Search{' '}
              <input
                className="input"
                style={{ width: '100%' }}
                type="search"
                aria-label="Search"
                placeholder="Search by name"
                value={query}
                disabled={opening}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div role="group" aria-label="Item type" style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className={`btn btn-toggle${kind === 'workbooks' ? ' active' : ''}`}
                aria-pressed={kind === 'workbooks'}
                disabled={opening}
                onClick={() => chooseKind('workbooks')}
              >
                Workbooks
              </button>
              <button
                type="button"
                className={`btn btn-toggle${kind === 'datasources' ? ' active' : ''}`}
                aria-pressed={kind === 'datasources'}
                disabled={opening}
                onClick={() => chooseKind('datasources')}
              >
                Data sources
              </button>
            </div>
          </div>

          {visibleError && (
            <div
              className="error-message"
              role="alert"
              style={{ marginBottom: 12, color: 'var(--danger, #b42318)' }}
            >
              {visibleError}
            </div>
          )}

          <div style={{ maxHeight: '52vh', minHeight: 180, overflow: 'auto' }}>
            <table
              className="server-items-table"
              aria-label={kind === 'workbooks' ? 'Workbooks' : 'Data sources'}
              style={{ width: '100%', borderCollapse: 'collapse' }}
              aria-busy={loadingItems}
            >
              <thead>
                <tr>
                  {['Name', 'Project', 'Owner', 'Updated'].map((heading) => (
                    <th key={heading} style={cellStyle}>
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loadingItems && (
                  <tr>
                    <td colSpan={4} style={cellStyle} role="status">
                      Loading…
                    </td>
                  </tr>
                )}
                {!loadingItems && !itemsError && items.length === 0 && (
                  <tr>
                    <td colSpan={4} style={cellStyle}>
                      {kind === 'workbooks'
                        ? 'No workbooks found.'
                        : 'No data sources found.'}
                    </td>
                  </tr>
                )}
                {!loadingItems &&
                  !itemsError &&
                  items.map((item) => {
                    const isSelected = item.id === selectedId;
                    return (
                      <tr
                        key={`${kind}:${item.id}`}
                        tabIndex={0}
                        aria-selected={isSelected}
                        style={{
                          cursor: 'pointer',
                          background: isSelected
                            ? 'var(--selected-bg, #e8f0fe)'
                            : undefined,
                        }}
                        onClick={() => {
                          setSelectedId(item.id);
                          setOpenError(null);
                        }}
                        onDoubleClick={() => void openItem(item)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void openItem(item);
                          }
                        }}
                      >
                        <td style={cellStyle}>{item.name}</td>
                        <td style={cellStyle}>{projectLabel(item, projects)}</td>
                        <td style={cellStyle}>{item.owner || '—'}</td>
                        <td style={cellStyle}>
                          <time dateTime={item.updated || undefined}>
                            {item.updated || '—'}
                          </time>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>

        <footer
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 20px',
            borderTop: '1px solid var(--border, #e2e6eb)',
          }}
        >
          <button type="button" className="btn" disabled={opening} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selected || opening}
            onClick={() => {
              if (selected) void openItem(selected);
            }}
          >
            {opening ? 'Opening…' : 'Open'}
          </button>
        </footer>
      </section>
    </div>
  );
}

export default OpenFromServerDialog;
