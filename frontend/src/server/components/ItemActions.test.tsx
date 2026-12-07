// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import { ItemActions } from './ItemActions';
import { ToastProvider } from '../components/Toast';
import type { CopyDialogProps } from './CopyDialog';
import type { MoveDialogProps } from '../components/MoveDialog';
import type { OwnerDialogProps } from './OwnerDialog';
import type { PermissionsDialogProps } from '../components/PermissionsDialog';
import type { RevisionHistoryProps } from '../components/RevisionHistory';

vi.mock('../serverApi', () => ({
  serverApi: {
    downloadUrl: vi.fn(),
    deleteItem: vi.fn(),
  },
}));

vi.mock('../components/RevisionHistory', () => ({
  RevisionHistory: ({
    kind,
    itemId,
    canRestore,
    canDownload,
    onRestored,
  }: RevisionHistoryProps) => (
    <div
      data-testid="revision-history"
      data-kind={kind}
      data-item-id={String(itemId)}
      data-can-restore={String(canRestore)}
      data-can-download={String(canDownload)}
    >
      <button type="button" data-testid="restore-1" onClick={onRestored}>
        Restore
      </button>
    </div>
  ),
}));

vi.mock('../components/PermissionsDialog', () => ({
  PermissionsDialog: ({
    kind,
    itemId,
    itemName,
    onClose,
    onSaved,
  }: PermissionsDialogProps) => (
    <div
      data-testid="permissions-dialog"
      data-kind={kind}
      data-item-id={String(itemId)}
    >
      <span>{itemName}</span>
      <button
        type="button"
        data-testid="perm-save"
        onClick={() => {
          onSaved?.();
          onClose();
        }}
      >
        Save
      </button>
    </div>
  ),
}));

vi.mock('../components/MoveDialog', () => ({
  MoveDialog: ({
    kind,
    itemId,
    currentProjectId,
    onMoved,
  }: MoveDialogProps) => (
    <div
      data-testid="move-dialog"
      data-kind={kind}
      data-item-id={String(itemId)}
      data-current-project-id={String(currentProjectId)}
    >
      <button type="button" data-testid="move-submit" onClick={onMoved}>
        Move
      </button>
    </div>
  ),
}));

vi.mock('./CopyDialog', () => ({
  CopyDialog: ({
    kind,
    itemId,
    itemName,
    currentProjectId,
    onClose,
    onCopied,
  }: CopyDialogProps) => (
    <div
      data-testid="copy-dialog"
      data-kind={kind}
      data-item-id={String(itemId)}
      data-current-project-id={String(currentProjectId)}
    >
      <span>{itemName}</span>
      <button
        type="button"
        data-testid="copy-save"
        onClick={() => {
          onCopied(42);
          onClose();
        }}
      >
        Copy
      </button>
    </div>
  ),
}));

vi.mock('./OwnerDialog', () => ({
  OwnerDialog: ({
    kind,
    itemId,
    currentOwnerId,
    onClose,
    onSaved,
  }: OwnerDialogProps) => (
    <div
      data-testid="owner-dialog"
      data-kind={kind}
      data-item-id={String(itemId)}
      data-current-owner-id={String(currentOwnerId)}
    >
      <button
        type="button"
        data-testid="owner-save"
        onClick={() => {
          onSaved();
          onClose();
        }}
      >
        Save
      </button>
    </div>
  ),
}));

const downloadUrlMock = vi.mocked(serverApi.downloadUrl);
const deleteItemMock = vi.mocked(serverApi.deleteItem);
const baseItem = { id: 7, name: 'Sales', projectId: 3, ownerId: 2 };

function renderActions(
  capabilities: string[],
  isAdmin = false,
  kind: 'workbooks' | 'datasources' = 'workbooks',
) {
  const onChanged = vi.fn();
  const onDeleted = vi.fn();
  render(
    <ToastProvider>
      <ItemActions
        kind={kind}
        item={{ ...baseItem, capabilities }}
        isAdmin={isAdmin}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />
    </ToastProvider>,
  );
  return { onChanged, onDeleted };
}

function openMenu(): void {
  fireEvent.click(screen.getByTestId('actions-menu'));
}

beforeEach(() => {
  downloadUrlMock.mockReset().mockReturnValue('/downloads/workbooks-7');
  deleteItemMock.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

it('shows only allowed actions and builds the download link', () => {
  renderActions(['ExportXml'], true);
  openMenu();

  expect(screen.getByTestId('action-download')).toHaveAttribute(
    'href',
    '/downloads/workbooks-7',
  );
  expect(downloadUrlMock).toHaveBeenCalledWith('workbooks', 7);
  expect(screen.getByTestId('action-history')).toBeInTheDocument();
  expect(screen.getByTestId('action-permissions')).toBeInTheDocument();
  expect(screen.queryByTestId('action-move')).not.toBeInTheDocument();
  expect(screen.queryByTestId('action-delete')).not.toBeInTheDocument();
});

it('toggles the menu and closes it on Escape and outside click', () => {
  renderActions(['ExportXml']);
  const trigger = screen.getByTestId('actions-menu');

  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(trigger);
  expect(screen.getByTestId('action-download')).toBeInTheDocument();
  fireEvent.click(trigger);
  expect(screen.queryByTestId('action-download')).not.toBeInTheDocument();

  fireEvent.click(trigger);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByTestId('action-download')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  fireEvent.click(document.body);
  expect(screen.queryByTestId('action-download')).not.toBeInTheDocument();
});

it('opens revision history with the correct flags and forwards changes', () => {
  const { onChanged } = renderActions(['Write']);
  openMenu();
  fireEvent.click(screen.getByTestId('action-history'));

  const dialog = screen.getByTestId('revision-history');
  expect(dialog).toHaveAttribute('data-kind', 'workbooks');
  expect(dialog).toHaveAttribute('data-item-id', '7');
  expect(dialog).toHaveAttribute('data-can-restore', 'true');
  expect(dialog).toHaveAttribute('data-can-download', 'false');
  expect(screen.queryByTestId('action-history')).not.toBeInTheDocument();

  fireEvent.click(screen.getByTestId('restore-1'));
  expect(onChanged).toHaveBeenCalledTimes(1);
});

it('wires permissions and move dialogs to the item and onChanged', () => {
  const { onChanged } = renderActions(['ChangePermissions', 'ChangeHierarchy']);

  openMenu();
  fireEvent.click(screen.getByTestId('action-permissions'));
  const permissions = screen.getByTestId('permissions-dialog');
  expect(permissions).toHaveAttribute('data-kind', 'workbooks');
  expect(permissions).toHaveAttribute('data-item-id', '7');
  expect(permissions).toHaveTextContent('Sales');
  fireEvent.click(screen.getByTestId('perm-save'));
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('permissions-dialog')).not.toBeInTheDocument();

  openMenu();
  fireEvent.click(screen.getByTestId('action-move'));
  const move = screen.getByTestId('move-dialog');
  expect(move).toHaveAttribute('data-item-id', '7');
  expect(move).toHaveAttribute('data-current-project-id', '3');
  fireEvent.click(screen.getByTestId('move-submit'));
  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('move-dialog')).not.toBeInTheDocument();
});

it('deletes only after confirmation', async () => {
  const { onChanged, onDeleted } = renderActions(['Delete']);
  openMenu();
  fireEvent.click(screen.getByTestId('action-delete'));

  expect(screen.getByText('Delete Sales?')).toBeInTheDocument();
  expect(screen.getByTestId('confirm-ok')).toHaveClass('srv-btn-danger');
  expect(deleteItemMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId('confirm-ok'));
  await waitFor(() => {
    expect(deleteItemMock).toHaveBeenCalledWith('workbooks', 7);
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
  expect(onChanged).not.toHaveBeenCalled();
});

it('shows delete API errors in a toast', async () => {
  deleteItemMock.mockRejectedValueOnce(new Error('Data source is in use'));
  const { onDeleted } = renderActions(['Delete'], false, 'datasources');

  openMenu();
  fireEvent.click(screen.getByTestId('action-delete'));
  fireEvent.click(screen.getByTestId('confirm-ok'));

  expect(await screen.findByTestId('toast')).toHaveTextContent(
    'Data source is in use',
  );
  expect(deleteItemMock).toHaveBeenCalledWith('datasources', 7);
  expect(onDeleted).not.toHaveBeenCalled();
});

it('offers a Tableau workbook download for workbooks only', () => {
  renderActions(['ExportXml'], true);
  openMenu();
  expect(screen.getByTestId('action-download-tableau')).toHaveTextContent(
    'Download as Tableau Workbook',
  );
  expect(downloadUrlMock).toHaveBeenCalledWith('workbooks', 7, undefined, 'twbx');
});

it('opens the copy dialog and navigates to the copied item', () => {
  renderActions(['ExportXml']);
  openMenu();
  fireEvent.click(screen.getByTestId('action-copy'));

  const dialog = screen.getByTestId('copy-dialog');
  expect(dialog).toHaveAttribute('data-kind', 'workbooks');
  expect(dialog).toHaveAttribute('data-item-id', '7');
  expect(dialog).toHaveAttribute('data-current-project-id', '3');
  expect(dialog).toHaveTextContent('Sales');
  expect(screen.queryByTestId('action-copy')).not.toBeInTheDocument();

  fireEvent.click(screen.getByTestId('copy-save'));
  expect(window.location.hash).toBe('#/workbooks/42');
  expect(screen.queryByTestId('copy-dialog')).not.toBeInTheDocument();
});

it('opens the owner dialog and forwards saved changes', () => {
  const { onChanged } = renderActions([], true);
  openMenu();
  fireEvent.click(screen.getByTestId('action-owner'));

  const dialog = screen.getByTestId('owner-dialog');
  expect(dialog).toHaveAttribute('data-kind', 'workbooks');
  expect(dialog).toHaveAttribute('data-item-id', '7');
  expect(dialog).toHaveAttribute('data-current-owner-id', '2');
  expect(screen.queryByTestId('action-owner')).not.toBeInTheDocument();

  fireEvent.click(screen.getByTestId('owner-save'));
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('owner-dialog')).not.toBeInTheDocument();
});


it('lists the actions in Tableau wording with Delete last, after a separator', () => {
  renderActions(['ExportXml', 'Write', 'ChangePermissions', 'Delete', 'ChangeHierarchy'], true);
  openMenu();
  const labels = screen.getAllByRole('menuitem').map((item) => item.textContent);
  expect(labels[labels.length - 1]).toBe('Delete…');
  expect(labels).toContain('Download as Tableau Workbook');
  expect(screen.getByRole('menu')).toContainElement(screen.getByRole('separator'));
});
