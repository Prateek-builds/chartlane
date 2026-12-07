// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { emptySheet, emptyWorkbook } from '../../types';
import { serverApi } from '../serverApi';
import type { ContentPermissions, DatasourceSummary, Project } from '../types';
import { Dialog } from './Dialog';

/** The blank workbook that web authoring opens: one empty sheet, optionally on a published data source. */
export function newWorkbookContent(name: string, datasource: DatasourceSummary | null): unknown {
  const workbook = emptyWorkbook(name);
  const source = datasource ? 'ds1' : '';
  if (datasource) {
    workbook.datasources = [{ id: 'ds1', name: datasource.name, published: { id: datasource.id } }] as never;
  }
  workbook.sheets = { 'Sheet 1': emptySheet(source) };
  workbook.order = ['Sheet 1'];
  return workbook;
}

export function NewWorkbookDialog({
  projects,
  defaultProjectId,
  onClose,
}: {
  projects: Project[];
  defaultProjectId: number | null;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState<number | null>(defaultProjectId ?? projects[0]?.id ?? null);
  const [datasourceId, setDatasourceId] = useState('');
  const [datasources, setDatasources] = useState<DatasourceSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => serverApi.listDatasources({}))
      .then((page) => active && setDatasources(page?.items ?? []))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || projectId === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      const source = datasources.find((item) => String(item.id) === datasourceId) ?? null;
      const created = await serverApi.publishWorkbook({
        name: trimmed,
        projectId,
        content: newWorkbookContent(trimmed, source),
        comment: 'Created with web authoring',
      });
      // web authoring: the editor opens the new workbook from the server
      window.location.assign(`/?server=${created.id}`);
    } catch (cause: unknown) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Could not create the workbook.');
      setBusy(false);
    }
  }

  const formId = `${id}-form`;
  return (
    <Dialog
      title="New Workbook"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid="new-workbook-create" disabled={busy || !name.trim() || projectId === null}>
            {busy ? 'Creating…' : 'Create and edit'}
          </button>
        </>
      }
    >
      <form id={formId} className="srv-dsd-form" data-testid="new-workbook-form" onSubmit={(event) => void create(event)}>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-name`}>Workbook name</label>
          <input id={`${id}-name`} data-testid="new-workbook-name" type="text" value={name} autoComplete="off" disabled={busy} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-project`}>Project</label>
          <select id={`${id}-project`} data-testid="new-workbook-project" value={projectId ?? ''} disabled={busy} onChange={(event) => setProjectId(Number(event.target.value))}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-ds`}>Connect to a published data source (optional)</label>
          <select id={`${id}-ds`} data-testid="new-workbook-datasource" value={datasourceId} disabled={busy} onChange={(event) => setDatasourceId(event.target.value)}>
            <option value="">None: choose it in the editor</option>
            {datasources.map((item) => (
              <option key={item.id} value={String(item.id)}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
        <p className="srv-muted">The workbook opens in web authoring, where you build the views and save back to the server.</p>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="new-workbook-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function indentedName(project: Project, byId: Map<number, Project>): string {
  let depth = 0;
  let parent = project.parentId;
  while (parent !== null && byId.has(parent) && depth < 10) {
    depth += 1;
    parent = byId.get(parent)?.parentId ?? null;
  }
  return `${'— '.repeat(depth)}${project.name}`;
}

/** New project: a dialog with name, description, parent project and the permission mode of its content. */
export function NewProjectDialog({
  projects,
  defaultParentId,
  onClose,
  onCreated,
}: {
  projects: Project[];
  defaultParentId: number | null;
  onClose: () => void;
  onCreated: (project: Project) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState(defaultParentId === null ? '' : String(defaultParentId));
  const [mode, setMode] = useState<ContentPermissions>('managed_by_owner');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(projects.map((project) => [project.id, project]));
  const formId = `${id}-form`;

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await serverApi.createProject({
        name: trimmed,
        ...(parentId ? { parentId: Number(parentId) } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        contentPermissions: mode,
      });
      onCreated(created);
      onClose();
    } catch (cause: unknown) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Could not create the project.');
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New Project"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid="new-project-submit" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create project'}
          </button>
        </>
      }
    >
      <form id={formId} className="srv-dsd-form" data-testid="new-project-form" onSubmit={(event) => void create(event)}>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-name`}>Project name</label>
          <input id={`${id}-name`} data-testid="new-project-name" type="text" value={name} autoComplete="off" required autoFocus disabled={busy} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-desc`}>Description (optional)</label>
          <textarea id={`${id}-desc`} data-testid="new-project-description" rows={3} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-parent`}>Parent project</label>
          <select id={`${id}-parent`} data-testid="new-project-parent" value={parentId} disabled={busy} onChange={(event) => setParentId(event.target.value)}>
            <option value="">None: top level</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {indentedName(project, byId)}
              </option>
            ))}
          </select>
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-mode`}>Content permissions</label>
          <select id={`${id}-mode`} data-testid="new-project-mode" value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as ContentPermissions)}>
            <option value="managed_by_owner">Managed by the owner</option>
            <option value="locked_to_project">Locked to the project</option>
          </select>
        </div>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="new-project-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** "New ▾" on the Explore page: Workbook (web authoring), Project. */
export function NewMenu({
  projects,
  projectId,
  canCreateProject = false,
  onProjectCreated,
}: {
  projects: Project[];
  projectId: number | null;
  canCreateProject?: boolean;
  onProjectCreated?: (project: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [projectDialog, setProjectDialog] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <div className="srv-item-actions" ref={rootRef}>
        <button type="button" className="srv-button srv-button-secondary srv-item-actions-trigger" data-testid="new-menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          New <span aria-hidden="true">▾</span>
        </button>
        {open && (
          <div className="srv-item-actions-menu" role="menu" aria-label="New">
            <button
              type="button"
              className="srv-item-actions-item"
              role="menuitem"
              data-testid="new-workbook"
              onClick={() => {
                setOpen(false);
                setDialog(true);
              }}
            >
              Workbook…
            </button>
            {canCreateProject && (
              <button
                type="button"
                className="srv-item-actions-item"
                role="menuitem"
                data-testid="new-menu-project"
                onClick={() => {
                  setOpen(false);
                  setProjectDialog(true);
                }}
              >
                Project…
              </button>
            )}
          </div>
        )}
      </div>
      {dialog && <NewWorkbookDialog projects={projects} defaultProjectId={projectId} onClose={() => setDialog(false)} />}
      {projectDialog && (
        <NewProjectDialog projects={projects} defaultParentId={projectId} onClose={() => setProjectDialog(false)} onCreated={(project) => onProjectCreated?.(project)} />
      )}
    </>
  );
}
