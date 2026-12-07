// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { serverApi } from '../serverApi';
import type {
  DatasourceDetail,
  Project,
  UserRow,
  WorkbookDetail,
} from '../types';
import { CopyDialog } from './CopyDialog';
import { OwnerDialog } from './OwnerDialog';
import { ToastProvider } from './Toast';

vi.mock('../serverApi', () => ({
  serverApi: {
    listProjects: vi.fn(),
    copyItem: vi.fn(),
    users: vi.fn(),
    patchWorkbook: vi.fn(),
    patchDatasource: vi.fn(),
  },
}));

const listProjects = vi.mocked(serverApi.listProjects);
const copyItem = vi.mocked(serverApi.copyItem);
const users = vi.mocked(serverApi.users);
const patchWorkbook = vi.mocked(serverApi.patchWorkbook);
const patchDatasource = vi.mocked(serverApi.patchDatasource);

function project(
  id: number,
  name: string,
  capabilities: string[] = ['Write'],
): Project {
  return {
    id,
    parentId: null,
    name,
    description: '',
    ownerId: 1,
    ownerName: 'Current Owner',
    contentPermissions: 'managed_by_owner',
    path: name,
    capabilities,
    workbookCount: 0,
    datasourceCount: 0,
  };
}

function workbookDetail(id: number): WorkbookDetail {
  return {
    id,
    name: `Workbook ${id}`,
    description: '',
    projectId: 1,
    projectPath: 'Alpha',
    ownerId: 1,
    ownerName: 'Current Owner',
    updatedAt: '2025-01-01T00:00:00Z',
    currentRevision: 1,
    tags: [],
    viewCount: 0,
    favorite: false,
    thumbnailUrl: '',
    views: [],
    usesDatasources: [],
    capabilities: ['Read', 'Write'],
    revisions: 1,
  };
}

function datasourceDetail(id: number): DatasourceDetail {
  return {
    id,
    name: `Data source ${id}`,
    description: '',
    projectId: 1,
    projectPath: 'Alpha',
    ownerId: 1,
    ownerName: 'Current Owner',
    updatedAt: '2025-01-01T00:00:00Z',
    currentRevision: 1,
    tags: [],
    viewCount: 0,
    favorite: false,
    thumbnailUrl: '',
    connectionType: 'postgresql',
    certified: false,
    certificationNote: '',
    capabilities: ['Read', 'Write'],
    revisions: 1,
  };
}

function user(id: number, displayName: string, siteRole = 'Creator'): UserRow {
  return {
    id,
    username: `user${id}`,
    displayName,
    email: null,
    siteRole,
    active: true,
    authSource: 'local',
    lastLogin: null,
  };
}

function renderWithToast(element: ReactElement) {
  return render(<ToastProvider>{element}</ToastProvider>);
}

beforeEach(() => {
  listProjects.mockReset();
  copyItem.mockReset();
  users.mockReset();
  patchWorkbook.mockReset();
  patchDatasource.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('CopyDialog', () => {
  it('copies with the entered name and writable project and returns the new id', async () => {
    listProjects.mockResolvedValue([
      project(1, 'Alpha'),
      project(2, 'Beta'),
      project(3, 'Read only', ['Read']),
    ]);
    copyItem.mockResolvedValue(workbookDetail(91));

    const onClose = vi.fn();
    const onCopied = vi.fn();
    renderWithToast(
      <CopyDialog
        kind="workbooks"
        itemId={7}
        itemName="Sales"
        currentProjectId={1}
        onClose={onClose}
        onCopied={onCopied}
      />,
    );

    const projectSelect = await screen.findByTestId('copy-project');
    expect(projectSelect).toHaveValue('1');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(
      screen.queryByRole('option', { name: 'Read only' }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('copy-name'), {
      target: { value: 'Sales for finance' },
    });
    fireEvent.change(projectSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('copy-save'));

    await waitFor(() => {
      expect(copyItem).toHaveBeenCalledWith('workbooks', 7, {
        name: 'Sales for finance',
        projectId: 2,
      });
    });
    await waitFor(() => {
      expect(onCopied).toHaveBeenCalledWith(91);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('toast')).toHaveTextContent('Copy saved');
  });

  it('omits an empty name so the server can supply the default copy name', async () => {
    listProjects.mockResolvedValue([project(1, 'Alpha')]);
    copyItem.mockResolvedValue(datasourceDetail(92));

    renderWithToast(
      <CopyDialog
        kind="datasources"
        itemId={5}
        itemName="Sales data"
        currentProjectId={1}
        onClose={vi.fn()}
        onCopied={vi.fn()}
      />,
    );

    await screen.findByTestId('copy-project');
    expect(screen.getByTestId('copy-name')).toHaveAttribute(
      'placeholder',
      'Sales data (copy)',
    );
    fireEvent.click(screen.getByTestId('copy-save'));

    await waitFor(() => {
      expect(copyItem).toHaveBeenCalledWith('datasources', 5, {
        projectId: 1,
      });
    });
    expect(copyItem.mock.calls[0]?.[2]).not.toHaveProperty('name');
  });

  it('shows copy API errors inline without closing or navigating', async () => {
    listProjects.mockResolvedValue([project(1, 'Alpha')]);
    copyItem.mockRejectedValue(
      Object.assign(new Error('A workbook with this name already exists.'), {
        status: 409,
      }),
    );

    const onClose = vi.fn();
    const onCopied = vi.fn();
    renderWithToast(
      <CopyDialog
        kind="workbooks"
        itemId={7}
        itemName="Sales"
        currentProjectId={1}
        onClose={onClose}
        onCopied={onCopied}
      />,
    );

    await screen.findByTestId('copy-project');
    fireEvent.change(screen.getByTestId('copy-name'), {
      target: { value: 'Sales' },
    });
    fireEvent.click(screen.getByTestId('copy-save'));

    expect(await screen.findByTestId('copy-error')).toHaveTextContent(
      'A workbook with this name already exists.',
    );
    expect(onCopied).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(screen.getByTestId('copy-save')).toBeEnabled();
  });
});

describe('OwnerDialog', () => {
  it('filters ineligible users and patches the selected workbook owner', async () => {
    users.mockResolvedValue([
      user(1, 'Current Owner', 'Creator'),
      user(2, 'New Owner', 'Explorer'),
      user(3, 'Viewer User', 'Viewer'),
      user(4, 'Unlicensed User', 'Unlicensed'),
    ]);
    patchWorkbook.mockResolvedValue(workbookDetail(8));

    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithToast(
      <OwnerDialog
        kind="workbooks"
        itemId={8}
        currentOwnerId={1}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const ownerSelect = await screen.findByTestId('owner-select');
    expect(ownerSelect).toHaveValue('1');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(
      screen.queryByRole('option', { name: 'Viewer User' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'Unlicensed User' }),
    ).not.toBeInTheDocument();

    fireEvent.change(ownerSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('owner-save'));

    await waitFor(() => {
      expect(patchWorkbook).toHaveBeenCalledWith(8, { ownerId: 2 });
    });
    expect(patchDatasource).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('toast')).toHaveTextContent(
      'Owner updated',
    );
  });

  it('uses the data source patch endpoint for data sources', async () => {
    users.mockResolvedValue([
      user(1, 'Current Owner', 'Creator'),
      user(2, 'New Owner', 'Creator'),
    ]);
    patchDatasource.mockResolvedValue(datasourceDetail(12));

    renderWithToast(
      <OwnerDialog
        kind="datasources"
        itemId={12}
        currentOwnerId={1}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const ownerSelect = await screen.findByTestId('owner-select');
    fireEvent.change(ownerSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('owner-save'));

    await waitFor(() => {
      expect(patchDatasource).toHaveBeenCalledWith(12, { ownerId: 2 });
    });
    expect(patchWorkbook).not.toHaveBeenCalled();
  });

  it('shows owner API errors inline without saving or closing', async () => {
    users.mockResolvedValue([
      user(1, 'Current Owner', 'Creator'),
      user(2, 'New Owner', 'Creator'),
    ]);
    patchWorkbook.mockRejectedValue(
      Object.assign(
        new Error('You do not have permission to change the owner.'),
        { status: 403 },
      ),
    );

    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithToast(
      <OwnerDialog
        kind="workbooks"
        itemId={8}
        currentOwnerId={1}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const ownerSelect = await screen.findByTestId('owner-select');
    fireEvent.change(ownerSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('owner-save'));

    expect(await screen.findByTestId('owner-error')).toHaveTextContent(
      'You do not have permission to change the owner.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(screen.getByTestId('owner-save')).toBeEnabled();
  });
});
