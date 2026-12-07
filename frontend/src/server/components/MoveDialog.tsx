// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { serverApi } from '../serverApi';
import type { Project } from '../types';
import { Dialog } from './Dialog';
import '../styles/dialogs.css';

export interface MoveDialogProps {
  kind: 'workbooks' | 'datasources';
  itemId: number;
  currentProjectId: number;
  onClose: () => void;
  onMoved: () => void;
}

interface Destination {
  project: Project;
  depth: number;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function projectDepth(project: Project, projectsById: Map<number, Project>): number {
  let depth = 0;
  let parentId = project.parentId;
  const visited = new Set<number>([project.id]);

  while (parentId !== null && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = projectsById.get(parentId);
    if (parent === undefined) {
      break;
    }
    depth += 1;
    parentId = parent.parentId;
  }

  return depth;
}

export function MoveDialog({
  kind,
  itemId,
  currentProjectId,
  onClose,
  onMoved,
}: MoveDialogProps) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [moving, setMoving] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadProjects(): Promise<void> {
      try {
        const result = await serverApi.listProjects();
        if (active) {
          setProjects(result);
        }
      } catch (caught: unknown) {
        if (active) {
          setProjects(null);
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
  }, []);

  const destinations = useMemo<Destination[]>(() => {
    const allProjects = projects ?? [];
    const projectsById = new Map(allProjects.map((project) => [project.id, project]));

    return allProjects
      .filter((project) => project.capabilities.includes('Write'))
      .sort(
        (left, right) =>
          left.path.localeCompare(right.path) ||
          left.name.localeCompare(right.name) ||
          left.id - right.id,
      )
      .map((project) => ({
        project,
        depth: projectDepth(project, projectsById),
      }));
  }, [projects]);

  async function move(): Promise<void> {
    if (
      selectedProjectId === null ||
      selectedProjectId === currentProjectId ||
      moving
    ) {
      return;
    }

    const destinationId = selectedProjectId;
    setMoving(true);
    setError(null);

    try {
      await serverApi.moveItem(kind, itemId, destinationId);
    } catch (caught: unknown) {
      setMoving(false);
      setError(errorMessage(caught, 'Unable to move this item.'));
      return;
    }

    setMoving(false);
    onMoved();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void move();
  }

  const title = kind === 'workbooks' ? 'Move workbook' : 'Move data source';
  const moveDisabled =
    loading ||
    moving ||
    projects === null ||
    selectedProjectId === null ||
    selectedProjectId === currentProjectId;

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="srv-move-dialog"
        data-testid="move-dialog"
        aria-busy={loading || moving}
        onSubmit={handleSubmit}
      >
        <p className="srv-move-help" id="srv-move-help">
          Choose a destination project. Only projects where you can save content are listed.
        </p>

        {error !== null && (
          <div className="srv-dialog-error" data-testid="move-error" role="alert">
            {error}
          </div>
        )}

        {loading && (
          <p className="srv-move-loading" data-testid="move-loading" role="status">
            Loading projects…
          </p>
        )}

        {!loading && projects !== null && destinations.length > 0 && (
          <div
            className="srv-move-projects"
            data-testid="move-project-list"
            role="radiogroup"
            aria-label="Destination project"
            aria-describedby="srv-move-help"
          >
            {destinations.map(({ project, depth }) => {
              const inputId = `srv-move-project-${project.id}`;
              const isCurrent = project.id === currentProjectId;

              return (
                <div
                  className="srv-move-project"
                  data-testid={`move-project-row-${project.id}`}
                  key={project.id}
                  style={{ paddingLeft: depth * 20 }}
                >
                  <input
                    id={inputId}
                    data-testid={`move-project-${project.id}`}
                    type="radio"
                    name="srv-move-destination"
                    value={project.id}
                    checked={selectedProjectId === project.id}
                    disabled={isCurrent || moving}
                    onChange={() => {
                      setSelectedProjectId(project.id);
                      setError(null);
                    }}
                  />
                  <label htmlFor={inputId}>
                    <span className="srv-move-project-name">{project.name}</span>
                    {isCurrent && <span className="srv-move-current"> (current)</span>}
                    <span className="srv-move-project-path">{project.path}</span>
                  </label>
                </div>
              );
            })}
          </div>
        )}

        {!loading && projects !== null && destinations.length === 0 && (
          <p className="srv-move-empty">No writable destination projects are available.</p>
        )}

        <div className="srv-dialog-actions">
          <button
            type="button"
            className="srv-button srv-button-secondary"
            data-testid="move-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="srv-button srv-button-primary"
            data-testid="move-submit"
            disabled={moveDisabled}
          >
            {moving ? 'Moving…' : 'Move'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
