// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { serverApi } from '../serverApi';
import type { UserRow } from '../types';
import { Dialog } from './Dialog';
import { useToast } from './Toast';
import '../styles/dialogs.css';

export interface OwnerDialogProps {
  kind: 'workbooks' | 'datasources';
  itemId: number;
  currentOwnerId: number;
  onClose: () => void;
  onSaved: () => void;
}

const EXCLUDED_SITE_ROLES = new Set(['Viewer', 'Unlicensed']);

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function userLabel(user: UserRow): string {
  return user.displayName.trim() || user.username;
}

export function OwnerDialog({
  kind,
  itemId,
  currentOwnerId,
  onClose,
  onSaved,
}: OwnerDialogProps) {
  const toast = useToast();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [selectedOwnerId, setSelectedOwnerId] = useState<number | null>(
    currentOwnerId,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    async function loadUsers(): Promise<void> {
      try {
        const result = await serverApi.users();
        if (!active) {
          return;
        }

        setUsers(result);
        const eligibleUsers = result.filter(
          (user) => !EXCLUDED_SITE_ROLES.has(user.siteRole),
        );
        setSelectedOwnerId(
          eligibleUsers.some((user) => user.id === currentOwnerId)
            ? currentOwnerId
            : null,
        );
      } catch (caught: unknown) {
        if (active) {
          setUsers(null);
          setSelectedOwnerId(null);
          setError(errorMessage(caught, 'Unable to load users.'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadUsers();
    return () => {
      active = false;
    };
  }, [currentOwnerId]);

  const eligibleUsers = useMemo(
    () =>
      (users ?? [])
        .filter((user) => !EXCLUDED_SITE_ROLES.has(user.siteRole))
        .sort(
          (left, right) =>
            userLabel(left).localeCompare(userLabel(right)) ||
            left.username.localeCompare(right.username) ||
            left.id - right.id,
        ),
    [users],
  );

  async function save(): Promise<void> {
    if (
      loading ||
      saving ||
      users === null ||
      selectedOwnerId === null ||
      selectedOwnerId === currentOwnerId
    ) {
      return;
    }

    const ownerId = selectedOwnerId;
    setSaving(true);
    setError(null);

    try {
      if (kind === 'workbooks') {
        await serverApi.patchWorkbook(itemId, { ownerId });
      } else {
        await serverApi.patchDatasource(itemId, { ownerId });
      }
    } catch (caught: unknown) {
      setSaving(false);
      setError(errorMessage(caught, 'Unable to change the owner.'));
      return;
    }

    setSaving(false);
    toast.show('Owner updated', 'success');
    onSaved();
    onClose();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void save();
  }

  const title =
    kind === 'workbooks' ? 'Change workbook owner' : 'Change data source owner';
  const saveDisabled =
    loading ||
    saving ||
    users === null ||
    selectedOwnerId === null ||
    selectedOwnerId === currentOwnerId;

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="srv-owner-dialog"
        data-testid="owner-dialog"
        aria-busy={loading || saving}
        onSubmit={handleSubmit}
      >
        <p className="srv-owner-help" id="srv-owner-help">
          Choose the user who will own this content. Viewer and unlicensed users
          cannot be selected.
        </p>

        {error !== null && (
          <div className="srv-dialog-error" data-testid="owner-error" role="alert">
            {error}
          </div>
        )}

        {loading && (
          <p className="srv-owner-loading" data-testid="owner-loading" role="status">
            Loading users…
          </p>
        )}

        {!loading && users !== null && (
          <div className="srv-owner-field">
            <label htmlFor="srv-owner-select">Owner</label>
            <select
              id="srv-owner-select"
              name="ownerId"
              data-testid="owner-select"
              aria-describedby="srv-owner-help"
              value={selectedOwnerId === null ? '' : String(selectedOwnerId)}
              disabled={saving || eligibleUsers.length === 0}
              onChange={(event) => {
                const value = event.target.value;
                setSelectedOwnerId(value === '' ? null : Number(value));
                setError(null);
              }}
            >
              {selectedOwnerId === null && (
                <option value="">Select an owner</option>
              )}
              {eligibleUsers.map((user) => (
                <option key={user.id} value={user.id}>
                  {userLabel(user)}
                </option>
              ))}
            </select>
          </div>
        )}

        {!loading && users !== null && eligibleUsers.length === 0 && (
          <p className="srv-owner-empty">No eligible users are available.</p>
        )}

        <div className="srv-dialog-actions">
          <button
            type="button"
            className="srv-button srv-button-secondary"
            data-testid="owner-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="srv-button srv-button-primary"
            data-testid="owner-save"
            disabled={saveDisabled}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
