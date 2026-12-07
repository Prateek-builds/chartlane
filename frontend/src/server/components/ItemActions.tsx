// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import '../styles/itemactions.css';
import { serverApi } from '../serverApi';
import type { ContentKind } from '../types';
import { navigate, routeHref } from '../router';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CopyDialog } from './CopyDialog';
import { MoveDialog } from '../components/MoveDialog';
import { OwnerDialog } from './OwnerDialog';
import { PermissionsDialog } from '../components/PermissionsDialog';
import { RevisionHistory } from '../components/RevisionHistory';
import { useToast } from '../components/Toast';

export interface ItemActionsItem {
  id: number;
  name: string;
  projectId: number;
  ownerId: number;
  capabilities: string[];
}

export interface ItemActionsProps {
  kind: ContentKind;
  item: ItemActionsItem;
  isAdmin: boolean;
  onChanged: () => void;
  onDeleted: () => void;
  /** Extra entries at the top of the menu (for example Refresh Extracts… on a data source). */
  extraActions?: Array<{ key: string; label: string; onSelect: () => void }>;
}

type DialogName = 'history' | 'permissions' | 'move' | 'copy' | 'owner' | 'delete';

function deleteErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return 'Unable to delete this item.';
}

export function ItemActions({
  kind,
  item,
  isAdmin,
  onChanged,
  onDeleted,
  extraActions = [],
}: ItemActionsProps) {
  const { show: showToast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeDialog, setActiveDialog] = useState<DialogName | null>(null);
  const [deleting, setDeleting] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const canRestore = item.capabilities.includes('Write');
  const canDownload = item.capabilities.includes('ExportXml');
  const canCopy = item.capabilities.includes('ExportXml');
  const canViewHistory = canRestore || canDownload;
  const canChangePermissions =
    item.capabilities.includes('ChangePermissions') || isAdmin;
  const canChangeOwner = canChangePermissions;
  const canMove = item.capabilities.includes('ChangeHierarchy');
  const canDelete = item.capabilities.includes('Delete');

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      triggerRef.current?.focus();
    }

    function handleOutsideClick(event: MouseEvent): void {
      const container = rootRef.current;
      const target = event.target;
      if (
        container !== null &&
        target instanceof Node &&
        container.contains(target)
      ) {
        return;
      }
      setMenuOpen(false);
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [menuOpen]);

  function closeMenu(): void {
    setMenuOpen(false);
  }

  function openDialog(dialog: DialogName): void {
    setMenuOpen(false);
    setActiveDialog(dialog);
  }

  async function confirmDelete(): Promise<void> {
    if (deleting) return;

    setDeleting(true);
    try {
      await serverApi.deleteItem(kind, item.id);
    } catch (cause: unknown) {
      setDeleting(false);
      showToast(deleteErrorMessage(cause), 'error');
      return;
    }

    setDeleting(false);
    setActiveDialog(null);
    onDeleted();
  }

  return (
    <>
      <div className="srv-item-actions" ref={rootRef}>
        <button
          ref={triggerRef}
          type="button"
          className="srv-button srv-button-secondary srv-item-actions-trigger"
          data-testid="actions-menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen((open) => !open)}
        >
          Actions <span aria-hidden="true">▾</span>
        </button>

        {menuOpen && (
          <div
            id={menuId}
            className="srv-item-actions-menu"
            role="menu"
            aria-label="Item actions"
          >
            {extraActions.map((extra) => (
              <button
                key={extra.key}
                type="button"
                className="srv-item-actions-item"
                data-testid={`action-extra-${extra.key}`}
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  extra.onSelect();
                }}
              >
                {extra.label}
              </button>
            ))}
            {canDownload && (
              <a
                className="srv-item-actions-item"
                data-testid="action-download"
                role="menuitem"
                href={serverApi.downloadUrl(kind, item.id)}
                download
                onClick={closeMenu}
              >
                Download
              </a>
            )}
            {canDownload && kind === 'workbooks' && (
              <a
                className="srv-item-actions-item"
                data-testid="action-download-tableau"
                role="menuitem"
                href={serverApi.downloadUrl(kind, item.id, undefined, 'twbx')}
                download
                onClick={closeMenu}
              >
                Download as Tableau Workbook
              </a>
            )}
            {canCopy && (
              <button
                type="button"
                className="srv-item-actions-item"
                data-testid="action-copy"
                role="menuitem"
                onClick={() => openDialog('copy')}
              >
                Save a Copy…
              </button>
            )}
            {canViewHistory && (
              <button
                type="button"
                className="srv-item-actions-item"
                data-testid="action-history"
                role="menuitem"
                onClick={() => openDialog('history')}
              >
                Revision History…
              </button>
            )}
            {canChangePermissions && (
              <button
                type="button"
                className="srv-item-actions-item"
                data-testid="action-permissions"
                role="menuitem"
                onClick={() => openDialog('permissions')}
              >
                Permissions…
              </button>
            )}
            {canChangeOwner && (
              <button
                type="button"
                className="srv-item-actions-item"
                data-testid="action-owner"
                role="menuitem"
                onClick={() => openDialog('owner')}
              >
                Change Owner…
              </button>
            )}
            {canMove && (
              <button
                type="button"
                className="srv-item-actions-item"
                data-testid="action-move"
                role="menuitem"
                onClick={() => openDialog('move')}
              >
                Move…
              </button>
            )}
            {canDelete && <div className="srv-item-actions-sep" role="separator" />}
            {canDelete && (
              <button
                type="button"
                className="srv-item-actions-item srv-item-actions-danger"
                data-testid="action-delete"
                role="menuitem"
                onClick={() => openDialog('delete')}
              >
                Delete…
              </button>
            )}
          </div>
        )}
      </div>

      {activeDialog === 'history' && (
        <RevisionHistory
          kind={kind}
          itemId={item.id}
          canRestore={canRestore}
          canDownload={canDownload}
          onClose={() => setActiveDialog(null)}
          onRestored={onChanged}
        />
      )}

      {activeDialog === 'permissions' && (
        <PermissionsDialog
          kind={kind}
          itemId={item.id}
          itemName={item.name}
          onClose={() => setActiveDialog(null)}
          onSaved={onChanged}
        />
      )}

      {activeDialog === 'copy' && (
        <CopyDialog
          kind={kind}
          itemId={item.id}
          itemName={item.name}
          currentProjectId={item.projectId}
          onClose={() => setActiveDialog(null)}
          onCopied={(id) => {
            navigate(
              routeHref(kind === 'workbooks' ? 'workbook' : 'datasource', { id }),
            );
          }}
        />
      )}

      {activeDialog === 'owner' && (
        <OwnerDialog
          kind={kind}
          itemId={item.id}
          currentOwnerId={item.ownerId}
          onClose={() => setActiveDialog(null)}
          onSaved={onChanged}
        />
      )}

      {activeDialog === 'move' && (
        <MoveDialog
          kind={kind}
          itemId={item.id}
          currentProjectId={item.projectId}
          onClose={() => setActiveDialog(null)}
          onMoved={() => {
            setActiveDialog(null);
            onChanged();
          }}
        />
      )}

      {activeDialog === 'delete' && (
        <ConfirmDialog
          title={kind === 'workbooks' ? 'Delete workbook' : 'Delete data source'}
          message={`Delete ${item.name}?`}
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
