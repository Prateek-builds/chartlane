// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../types';
import { ProjectActions } from './ProjectActions';

interface MockPermissionsDialogProps {
  kind: 'projects' | 'workbooks' | 'datasources';
  itemId: number;
  itemName: string;
  contentPermissions?: string;
  onClose: () => void;
  onSaved?: () => void;
}

const mocks = vi.hoisted(() => ({
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  showToast: vi.fn(),
  permissionsDialog: vi.fn(),
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    updateProject: mocks.updateProject,
    deleteProject: mocks.deleteProject,
  },
}));

vi.mock('./Toast', () => ({
  useToast: () => ({ show: mocks.showToast }),
}));

vi.mock('./PermissionsDialog', () => ({
  PermissionsDialog: (props: MockPermissionsDialogProps) => {
    mocks.permissionsDialog(props);
    return (
      <div data-testid="permissions-dialog">
        <span>{props.itemName}</span>
        <button
          type="button"
          data-testid="permissions-dialog-save"
          onClick={() => props.onSaved?.()}
        >
          Save permissions
        </button>
        <button
          type="button"
          data-testid="permissions-dialog-close"
          onClick={props.onClose}
        >
          Close permissions
        </button>
      </div>
    );
  },
}));

const baseProject: Project = {
  id: 7,
  parentId: null,
  name: 'Analytics',
  description: 'Shared analytics content',
  ownerId: 3,
  ownerName: 'Project Owner',
  contentPermissions: 'managed_by_owner',
  path: 'Analytics',
  capabilities: ['Read', 'ProjectLeader'],
  workbookCount: 4,
  datasourceCount: 2,
};

function renderActions(
  options: { isAdmin?: boolean; project?: Partial<Project> } = {},
) {
  const onChanged = vi.fn();
  const onDeleted = vi.fn();
  const project = { ...baseProject, ...options.project };

  render(
    <ProjectActions
      project={project}
      isAdmin={options.isAdmin ?? false}
      onChanged={onChanged}
      onDeleted={onDeleted}
    />,
  );

  return { onChanged, onDeleted, project };
}

function openMenu(): void {
  fireEvent.click(screen.getByTestId('project-actions'));
}

function openRename(): void {
  openMenu();
  fireEvent.click(screen.getByTestId('project-action-rename'));
}

function openDelete(): void {
  openMenu();
  fireEvent.click(screen.getByTestId('project-action-delete'));
}

describe('ProjectActions', () => {
  beforeEach(() => {
    mocks.updateProject.mockReset();
    mocks.deleteProject.mockReset();
    mocks.showToast.mockReset();
    mocks.permissionsDialog.mockReset();
    mocks.updateProject.mockResolvedValue(baseProject);
    mocks.deleteProject.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders only for project leaders and administrators', () => {
    const onChanged = vi.fn();
    const onDeleted = vi.fn();
    const ordinaryProject = { ...baseProject, capabilities: ['Read'] };

    const view = render(
      <ProjectActions
        project={ordinaryProject}
        isAdmin={false}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />,
    );
    expect(screen.queryByTestId('project-actions')).not.toBeInTheDocument();

    view.rerender(
      <ProjectActions
        project={ordinaryProject}
        isAdmin
        onChanged={onChanged}
        onDeleted={onDeleted}
      />,
    );
    expect(screen.getByTestId('project-actions')).toBeInTheDocument();

    view.rerender(
      <ProjectActions
        project={baseProject}
        isAdmin={false}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />,
    );
    expect(screen.getByTestId('project-actions')).toBeInTheDocument();
  });

  it('opens the menu and closes it on Escape and outside clicks', () => {
    renderActions();
    const trigger = screen.getByTestId('project-actions');

    openMenu();
    expect(
      screen.getByRole('menu', { name: 'Project actions' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('project-action-permissions')).toHaveTextContent(
      'Permissions...',
    );
    expect(screen.getByTestId('project-action-rename')).toHaveTextContent(
      'Rename...',
    );
    expect(screen.getByTestId('project-action-delete')).toHaveTextContent(
      'Delete project',
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.click(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens project permissions and forwards saves and closure', () => {
    const { onChanged } = renderActions();

    openMenu();
    fireEvent.click(screen.getByTestId('project-action-permissions'));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('permissions-dialog')).toBeInTheDocument();
    expect(mocks.permissionsDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'projects',
        itemId: baseProject.id,
        itemName: baseProject.name,
        contentPermissions: baseProject.contentPermissions,
        onSaved: onChanged,
        onClose: expect.any(Function),
      }),
    );

    fireEvent.click(screen.getByTestId('permissions-dialog-save'));
    expect(onChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('permissions-dialog-close'));
    expect(screen.queryByTestId('permissions-dialog')).not.toBeInTheDocument();
  });

  it('renames a project and notifies the parent after saving', async () => {
    const { onChanged } = renderActions();

    openRename();
    const input = screen.getByTestId('project-rename-input');
    expect(input).toHaveValue(baseProject.name);

    fireEvent.change(input, { target: { value: 'Executive Analytics' } });
    fireEvent.click(screen.getByTestId('project-rename-save'));

    await waitFor(() => {
      expect(mocks.updateProject).toHaveBeenCalledWith(baseProject.id, {
        name: 'Executive Analytics',
      });
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));

    expect(
      screen.queryByTestId('project-rename-input'),
    ).not.toBeInTheDocument();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('keeps the rename form open and shows an error when saving fails', async () => {
    mocks.updateProject.mockRejectedValueOnce(new Error('Name already exists'));
    const { onChanged } = renderActions();

    openRename();
    const input = screen.getByTestId('project-rename-input');
    fireEvent.change(input, { target: { value: 'Executive Analytics' } });
    fireEvent.click(screen.getByTestId('project-rename-save'));

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Name already exists',
        'error',
      );
    });

    expect(onChanged).not.toHaveBeenCalled();
    expect(input).toHaveValue('Executive Analytics');
    expect(screen.getByTestId('project-rename-save')).toBeEnabled();
  });

  it('confirms deletion, deletes the project, and calls onDeleted', async () => {
    const { onChanged, onDeleted } = renderActions();

    openDelete();
    const confirmButton = screen.getByTestId('confirm-ok');
    expect(confirmButton).toHaveClass('srv-btn-danger');

    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(mocks.deleteProject).toHaveBeenCalledWith(baseProject.id);
    });
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));

    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByTestId('confirm-ok')).not.toBeInTheDocument();
  });

  it('shows deletion errors and leaves the confirmation open', async () => {
    mocks.deleteProject.mockRejectedValueOnce(
      new Error('Project contains content'),
    );
    const { onDeleted } = renderActions();

    openDelete();
    fireEvent.click(screen.getByTestId('confirm-ok'));

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Project contains content',
        'error',
      );
    });

    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-ok')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('Delete');
  });
});
