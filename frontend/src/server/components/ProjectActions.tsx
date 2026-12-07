// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import { serverApi } from '../serverApi';
import type { Project } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { PermissionsDialog } from './PermissionsDialog';
import { useToast } from './Toast';
import '../styles/projectactions.css';

export interface ProjectActionsProps {
  project: Project;
  isAdmin: boolean;
  onChanged: () => void;
  onDeleted: () => void;
}

type PanelName = 'menu' | 'rename';
type DialogName = 'permissions' | 'delete';

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function ProjectActionsControl({
  project,
  onChanged,
  onDeleted,
}: ProjectActionsProps) {
  const { show: showToast } = useToast();
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [activeDialog, setActiveDialog] = useState<DialogName | null>(null);
  const [name, setName] = useState(project.name);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const menuId = useId();
  const renameFormId = useId();
  const renameInputId = `${renameFormId}-name`;

  useEffect(() => {
    if (panel === null) return undefined;

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPanel(null);
      triggerRef.current?.focus();
    }

    function handleOutsideClick(event: MouseEvent): void {
      const container = rootRef.current;
      if (container !== null) {
        if (event.composedPath().includes(container)) return;

        const target = event.target;
        if (target instanceof Node && container.contains(target)) return;
      }
      setPanel(null);
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [panel]);

  useEffect(() => {
    if (panel === 'rename') {
      renameInputRef.current?.focus();
    }
  }, [panel]);

  function openRename(): void {
    setName(project.name);
    setPanel('rename');
  }

  function openDialog(dialog: DialogName): void {
    setPanel(null);
    setActiveDialog(dialog);
  }

  async function saveRename(): Promise<void> {
    const nextName = name.trim();
    if (saving || nextName.length === 0) return;

    setSaving(true);
    try {
      await serverApi.updateProject(project.id, { name: nextName });
    } catch (cause: unknown) {
      setSaving(false);
      showToast(
        errorMessage(cause, 'Unable to rename this project.'),
        'error',
      );
      return;
    }

    setSaving(false);
    setPanel(null);
    onChanged();
  }

  async function confirmDelete(): Promise<void> {
    if (deleting) return;

    setDeleting(true);
    try {
      await serverApi.deleteProject(project.id);
    } catch (cause: unknown) {
      setDeleting(false);
      showToast(
        errorMessage(cause, 'Unable to delete this project.'),
        'error',
      );
      return;
    }

    setDeleting(false);
    setActiveDialog(null);
    onDeleted();
  }

  return (
    <>
      <div className="srv-project-actions" ref={rootRef}>
        <button
          ref={triggerRef}
          type="button"
          className="srv-button srv-button-secondary srv-project-actions-trigger"
          data-testid="project-actions"
          aria-haspopup="menu"
          aria-expanded={panel !== null}
          aria-controls={
            panel === 'menu'
              ? menuId
              : panel === 'rename'
                ? renameFormId
                : undefined
          }
          onClick={() => {
            setPanel((current) => (current === null ? 'menu' : null));
          }}
        >
          Project
        </button>

        {panel === 'menu' && (
          <div
            id={menuId}
            className="srv-project-actions-menu"
            role="menu"
            aria-label="Project actions"
          >
            <button
              type="button"
              className="srv-project-actions-item"
              data-testid="project-action-permissions"
              role="menuitem"
              onClick={() => openDialog('permissions')}
            >
              Permissions...
            </button>
            <button
              type="button"
              className="srv-project-actions-item"
              data-testid="project-action-rename"
              role="menuitem"
              onClick={openRename}
            >
              Rename...
            </button>
            <button
              type="button"
              className="srv-project-actions-item srv-project-actions-danger"
              data-testid="project-action-delete"
              role="menuitem"
              onClick={() => openDialog('delete')}
            >
              Delete project
            </button>
          </div>
        )}

        {panel === 'rename' && (
          <form
            id={renameFormId}
            className="srv-project-actions-rename"
            aria-label="Rename project"
            aria-busy={saving}
            onSubmit={(event) => {
              event.preventDefault();
              void saveRename();
            }}
          >
            <label
              className="srv-project-actions-rename-label"
              htmlFor={renameInputId}
            >
              Project name
            </label>
            <input
              ref={renameInputRef}
              id={renameInputId}
              className="srv-project-actions-rename-input"
              data-testid="project-rename-input"
              value={name}
              disabled={saving}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
            <div className="srv-project-actions-rename-actions">
              <button
                type="button"
                className="srv-button srv-button-secondary srv-project-actions-rename-cancel"
                disabled={saving}
                onClick={() => {
                  setPanel(null);
                  triggerRef.current?.focus();
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="srv-button srv-button-primary srv-project-actions-rename-save"
                data-testid="project-rename-save"
                disabled={saving || name.trim().length === 0}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </div>

      {activeDialog === 'permissions' && (
        <PermissionsDialog
          kind="projects"
          itemId={project.id}
          itemName={project.name}
          contentPermissions={project.contentPermissions}
          onClose={() => setActiveDialog(null)}
          onSaved={onChanged}
        />
      )}

      {activeDialog === 'delete' && (
        <ConfirmDialog
          title="Delete project"
          message={`Delete ${project.name}?`}
          confirmLabel={deleting ? 'Deleting…' : 'Delete'}
          danger
          onConfirm={() => {
            void confirmDelete();
          }}
          onCancel={() => {
            if (!deleting) setActiveDialog(null);
          }}
        />
      )}
    </>
  );
}

export function ProjectActions(props: ProjectActionsProps) {
  const canManage =
    props.isAdmin || props.project.capabilities.includes('ProjectLeader');

  if (!canManage) return null;

  return <ProjectActionsControl {...props} />;
}
