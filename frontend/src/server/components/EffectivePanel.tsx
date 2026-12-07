// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { ChangeEvent } from 'react';
import { serverApi } from '../serverApi';
import { CAP_LABELS } from '../types';
import type {
  EffectivePermissions,
  Page,
  PermissionKind,
  UserRow,
} from '../types';
import '../styles/dialogs.css';

interface EffectivePanelProps {
  kind: PermissionKind;
  itemId: number;
}

function normalizeUsers(response: UserRow[] | Page<UserRow>): UserRow[] {
  return Array.isArray(response) ? response : response.items;
}

function effectiveErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Unable to load effective permissions.';
}

export function EffectivePanel({ kind, itemId }: EffectivePanelProps) {
  const selectId = useId();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [result, setResult] = useState<EffectivePermissions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadUsers = async () => {
      try {
        const response = await serverApi.users();
        if (active) {
          setUsers(normalizeUsers(response));
        }
      } catch {
        // Only administrators can list users. Other viewers must not see this panel.
        if (active) {
          setUsers(null);
        }
      }
    };

    void loadUsers();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setResult(null);
    setError(null);

    if (selectedUserId === null) {
      return;
    }

    const loadEffectivePermissions = async () => {
      try {
        const response = await serverApi.effective(kind, itemId, selectedUserId);
        if (active) {
          setResult(response);
        }
      } catch (cause: unknown) {
        if (active) {
          setError(effectiveErrorMessage(cause));
        }
      }
    };

    void loadEffectivePermissions();
    return () => {
      active = false;
    };
  }, [kind, itemId, selectedUserId]);

  const handleUserChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.currentTarget.value;
    const parsed = Number(value);
    setSelectedUserId(value === '' || !Number.isInteger(parsed) ? null : parsed);
    setResult(null);
    setError(null);
  };

  if (users === null) {
    return null;
  }

  const loading = selectedUserId !== null && result === null && error === null;

  return (
    <section className="srv-effective" aria-label="Effective permissions">
      <div className="srv-effective-field">
        <label className="srv-effective-label" htmlFor={selectId}>
          Effective permissions for
        </label>
        <select
          id={selectId}
          className="srv-effective-select"
          data-testid="perm-effective-user"
          value={selectedUserId === null ? '' : String(selectedUserId)}
          onChange={handleUserChange}
        >
          <option value="">Select a user</option>
          {users.map((user) => (
            <option key={user.id} value={String(user.id)}>
              {user.displayName || user.username}
            </option>
          ))}
        </select>
      </div>

      {selectedUserId !== null && (
        <div
          className="srv-effective-result"
          data-testid="perm-effective-result"
          aria-live="polite"
          aria-busy={loading}
        >
          {error !== null ? (
            <span className="srv-effective-error" role="alert">
              {error}
            </span>
          ) : result === null ? (
            <span className="srv-effective-loading">Loading…</span>
          ) : result.capabilities.length === 0 ? (
            <span className="srv-effective-empty">No access</span>
          ) : (
            <div className="srv-effective-chips">
              {result.capabilities.map((capability) => (
                <span className="srv-effective-chip" key={capability}>
                  {CAP_LABELS[capability] ?? capability}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
