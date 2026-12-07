// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { serverApi } from '../serverApi';
import type { Project } from '../types';
import { Dialog } from './Dialog';
import { useToast } from './Toast';
import '../styles/dialogs.css';

export interface CopyDialogProps {
  kind: 'workbooks' | 'datasources';
  itemId: number;
  itemName: string;
  currentProjectId: number;
  onClose: () => void;
  onCopied: (newId: number) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

export function CopyDialog({
  kind,
  itemId,
  itemName,
  currentProjectId,
  onClose,
  onCopied,
}: CopyDialogProps) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(
    currentProjectId,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    async function loadProjects(): Promise<void> {
      try {
        const result = await serverApi.listProjects();
        if (!active) {
          return;
        }

        setProjects(result);
        const writableProjects = result.filter((project) =>
          project.capabilities.includes('Write'),
        );
        setSelectedProjectId(
          writableProjects.some((project) => project.id === currentProjectId)
            ? currentProjectId
            : writableProjects[0]?.id ?? null,
        );
      } catch (caught: unknown) {
        if (active) {
          setProjects(null);
          setSelectedProjectId(null);
          setError(errorMessage(caught, 'Unable to load projects.'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadProjects();
    return () => {
      active = false;
    };
  }, [currentProjectId]);

  const destinations = useMemo(
    () =>
      (projects ?? [])
        .filter((project) => project.capabilities.includes('Write'))
        .sort(
          (left, right) =>
            left.path.localeCompare(right.path) ||
            left.name.localeCompare(right.name) ||
            left.id - right.id,
        ),
    [projects],
  );

  async function copy(): Promise<void> {
    if (
      loading ||
      saving ||
      projects === null ||
      selectedProjectId === null
    ) {
      return;
    }

    const trimmedName = name.trim();
    const body: { name?: string; projectId: number } = {
      projectId: selectedProjectId,
    };
    if (trimmedName.length > 0) {
      body.name = trimmedName;
    }

    setSaving(true);
    setError(null);

    let newId: number;
    try {
      const result = await serverApi.copyItem(kind, itemId, body);
      newId = result.id;
    } catch (caught: unknown) {
      setSaving(false);
      setError(errorMessage(caught, 'Unable to copy this item.'));
      return;
    }

    setSaving(false);
    toast.show('Copy saved', 'success');
    onCopied(newId);
    onClose();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void copy();
  }

  const title = kind === 'workbooks' ? 'Copy workbook' : 'Copy data source';
  const defaultName = `${itemName} (copy)`;
  const saveDisabled =
    loading ||
    saving ||
    projects === null ||
    selectedProjectId === null ||
    destinations.length === 0;

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="srv-copy-dialog"
        data-testid="copy-dialog"
        aria-busy={loading || saving}
        onSubmit={handleSubmit}
      >
        {error !== null && (
          <div className="srv-dialog-error" data-testid="copy-error" role="alert">
            {error}
          </div>
        )}

        <div className="srv-copy-field">
          <label htmlFor="srv-copy-name">Name</label>
          <input
            id="srv-copy-name"
            name="name"
            type="text"
            data-testid="copy-name"
            value={name}
            placeholder={defaultName}
            aria-describedby="srv-copy-name-help"
            autoComplete="off"
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
          <p className="srv-copy-help" id="srv-copy-name-help">
            Leave blank to use the server default: {defaultName}.
          </p>
        </div>

        {loading && (
          <p className="srv-copy-loading" data-testid="copy-loading" role="status">
            Loading projects…
          </p>
        )}

        {!loading && projects !== null && (
          <div className="srv-copy-field">
            <label htmlFor="srv-copy-project">Project</label>
            <select
              id="srv-copy-project"
              name="projectId"
              data-testid="copy-project"
              value={selectedProjectId === null ? '' : String(selectedProjectId)}
              disabled={saving || destinations.length === 0}
              onChange={(event) => {
                const value = event.target.value;
                setSelectedProjectId(value === '' ? null : Number(value));
                setError(null);
              }}
            >
              {selectedProjectId === null && (
                <option value="">Select a project</option>
              )}
              {destinations.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.path || project.name}
                </option>
              ))}
            </select>
            <p className="srv-copy-help">
              Only projects where you can save content are listed.
            </p>
          </div>
        )}

        {!loading && projects !== null && destinations.length === 0 && (
          <p className="srv-copy-empty">No writable projects are available.</p>
        )}

        <div className="srv-dialog-actions">
          <button
            type="button"
            className="srv-button srv-button-secondary"
            data-testid="copy-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="srv-button srv-button-primary"
            data-testid="copy-save"
            disabled={saveDisabled}
          >
            {saving ? 'Copying…' : 'Copy'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
