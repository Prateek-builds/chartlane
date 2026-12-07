// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { useStore } from '../store';
import type { Workbook } from '../types';

export type PublishKind = 'workbooks' | 'datasources';
export type PublishResult = Record<string, unknown>;

export interface PublishDialogProps {
  open: boolean;
  onClose: () => void;
  kind: PublishKind;
  workbook?: Workbook;
  defaultName: string;
  onPublished: (result: PublishResult) => void;
}

interface Project {
  id: string;
  name: string;
  parentId: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function bodyDetail(body: unknown): string | null {
  if (!isRecord(body)) return null;
  for (const key of ['detail', 'message', 'error']) {
    const value = body[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function parseProjects(body: unknown): Project[] {
  let entries: unknown[] = [];
  if (Array.isArray(body)) entries = body;
  else if (isRecord(body) && Array.isArray(body.projects)) entries = body.projects;
  else if (isRecord(body) && Array.isArray(body.items)) entries = body.items;

  const projects: Project[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const rawId = entry.id ?? entry.projectId;
    if (typeof rawId !== 'string' && typeof rawId !== 'number') continue;
    const id = String(rawId);
    if (!id) continue;
    const rawParent = entry.parentId;
    const parentId =
      typeof rawParent === 'string' || typeof rawParent === 'number'
        ? String(rawParent)
        : null;
    projects.push({
      id,
      name: typeof entry.name === 'string' && entry.name ? entry.name : id,
      parentId,
    });
  }
  return projects;
}

function projectDepth(project: Project, byId: Map<string, Project>): number {
  let depth = 0;
  let parentId = project.parentId;
  const seen = new Set<string>([project.id]);

  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    depth += 1;
    const parent = byId.get(parentId);
    if (!parent) break;
    parentId = parent.parentId;
  }
  return depth;
}

function resultWarnings(result: PublishResult): string[] {
  const warnings = result.warnings;
  return Array.isArray(warnings)
    ? warnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
}

export function PublishDialog({
  open,
  onClose,
  kind,
  workbook,
  defaultName,
  onPublished,
}: PublishDialogProps) {
  const id = useId();
  const storeWorkbook = useStore((state) => state.workbook);
  const content = workbook ?? storeWorkbook;
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [extractMode, setExtractMode] = useState<'live' | 'extract'>('live');
  const [embedCredentials, setEmbedCredentials] = useState(false);
  const [permissions, setPermissions] = useState('project');
  const [includeExternalFiles, setIncludeExternalFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [published, setPublished] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let active = true;

    setName(defaultName);
    setDescription('');
    setTags('');
    setOverwrite(false);
    setExtractMode('live');
    setEmbedCredentials(false);
    setProjects([]);
    setProjectId('');
    setError(null);
    setWarnings([]);
    setPublished(false);
    setPublishing(false);
    setLoading(true);

    void (async () => {
      try {
        const response = await fetch('/api/desktop/server/projects', {
          headers: { Accept: 'application/json' },
          credentials: 'same-origin',
          signal: controller.signal,
        });
        const body = await readBody(response);
        if (!response.ok) {
          throw new Error(bodyDetail(body) ?? `Could not load projects (${response.status})`);
        }
        if (!active) return;
        const nextProjects = parseProjects(body);
        setProjects(nextProjects);
        setProjectId(nextProjects[0]?.id ?? '');
      } catch (cause) {
        if (!active || (cause instanceof Error && cause.name === 'AbortError')) return;
        setError(cause instanceof Error ? cause.message : 'Could not load projects');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [open, defaultName, kind]);

  if (!open) return null;

  const byId = new Map(projects.map((project) => [project.id, project]));
  const title = kind === 'workbooks' ? 'Publish workbook' : 'Publish data source';

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectId || !name.trim() || publishing) return;

    setPublishing(true);
    setError(null);
    setWarnings([]);
    setPublished(false);

    try {
      const response = await fetch('/api/desktop/server/publish', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          kind,
          projectId,
          name: name.trim(),
          workbook: content,
          overwrite,
          extractMode,
          embedCredentials,
          permissions,
          includeExternalFiles,
          description,
          tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        }),
      });
      const body = await readBody(response);

      if (response.status === 409) {
        setError('An item with this name already exists, tick Overwrite to replace it.');
        return;
      }
      if (!response.ok) {
        throw new Error(bodyDetail(body) ?? `Publish failed (${response.status})`);
      }

      const result: PublishResult = isRecord(body) ? body : {};
      setWarnings(resultWarnings(result));
      setPublished(true);
      onPublished(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Publish failed');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="modal-backdrop dialog-backdrop">
      <section
        className="modal dialog publish-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <header className="modal-header">
          <h2 id={`${id}-title`}>{title}</h2>
          <button
            type="button"
            className="btn btn-ghost"
            aria-label="Close publish dialog"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <form onSubmit={publish}>
          <div className="modal-body">
            {error && <div className="error-message" role="alert">{error}</div>}
            {published && <div className="success-message" role="status">Published successfully.</div>}

            <div className="form-field">
              <label htmlFor={`${id}-project`}>Project</label>
              <select
                id={`${id}-project`}
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
                disabled={loading || projects.length === 0 || publishing}
                aria-busy={loading}
              >
                {loading && <option value="">Loading projects…</option>}
                {!loading && projects.length === 0 && (
                  <option value="">No projects available</option>
                )}
                {projects.map((project) => (
                  <option
                    key={project.id}
                    value={project.id}
                    aria-label={project.name}
                  >
                    {`${'\u00a0\u00a0'.repeat(projectDepth(project, byId))}${project.name}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor={`${id}-name`}>Name</label>
              <input
                id={`${id}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                autoFocus
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${id}-description`}>Description</label>
              <textarea
                id={`${id}-description`}
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${id}-tags`}>Tags (comma separated)</label>
              <input
                id={`${id}-tags`}
                value={tags}
                onChange={(event) => setTags(event.target.value)}
                placeholder="sales, finance"
              />
            </div>

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(event) => setOverwrite(event.target.checked)}
              />
              Overwrite
            </label>

            <fieldset className="radio-group">
              <legend>Data</legend>
              <label>
                <input
                  type="radio"
                  name={`${id}-data`}
                  value="live"
                  checked={extractMode === 'live'}
                  onChange={() => setExtractMode('live')}
                />
                Live connection
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-data`}
                  value="extract"
                  checked={extractMode === 'extract'}
                  onChange={() => setExtractMode('extract')}
                />
                Extract
              </label>
            </fieldset>

            <fieldset className="radio-group">
              <legend>Credentials</legend>
              <label>
                <input
                  type="radio"
                  name={`${id}-credentials`}
                  checked={embedCredentials}
                  onChange={() => setEmbedCredentials(true)}
                />
                Embed password
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-credentials`}
                  checked={!embedCredentials}
                  onChange={() => setEmbedCredentials(false)}
                />
                Prompt users
              </label>
            </fieldset>

            <label>
              Permissions
              <select
                value={permissions}
                onChange={(event) => setPermissions(event.target.value)}
              >
                <option value="project">Same as the project</option>
                <option value="owner_only">Only me</option>
                <option value="all_users_view">All Users can view</option>
              </select>
            </label>

            {kind === 'workbooks' && (
              <label>
                <input
                  type="checkbox"
                  checked={includeExternalFiles}
                  onChange={(event) => setIncludeExternalFiles(event.target.checked)}
                />
                Include external files (packaged extracts, up to 20 MB)
              </label>
            )}

            {warnings.length > 0 && (
              <section className="warning-list" aria-label="Publish warnings">
                <h3>Warnings</h3>
                <ul>
                  {warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <footer className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={publishing || loading || !projectId || !name.trim()}
            >
              {publishing ? 'Publishing…' : 'Publish'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default PublishDialog;
