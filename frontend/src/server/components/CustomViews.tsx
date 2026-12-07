// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { serverApi } from '../serverApi';
import type { CustomView } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

export interface CustomViewsProps {
  workbookId: number;
  viewName: string;
  getState(): Record<string, unknown>;
  currentUserId: number;
  onApply(view: CustomView): void;
  /** Called after a view was saved, deleted or its default changed (the page refreshes its own list). */
  onChanged?(): void;
  /** Bumped by the page when the list changed elsewhere. */
  version?: number;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export function CustomViews({
  workbookId,
  viewName,
  getState,
  currentUserId,
  onApply,
  onChanged,
  version = 0,
}: CustomViewsProps): ReactElement {
  const [views, setViews] = useState<CustomView[]>([]);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CustomView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const result = await serverApi.customViews(workbookId);
      setViews((result ?? []).filter((view) => view.viewName === viewName));
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not load custom views'));
    } finally {
      setLoading(false);
    }
  }, [viewName, workbookId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || saving) {
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await serverApi.createCustomView(workbookId, {
        name: trimmedName,
        viewName,
        state: getState(),
        shared,
        ...(makeDefault ? { isDefault: true } : {}),
      });
      setName('');
      setShared(false);
      setMakeDefault(false);
      await load();
      onChanged?.();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not save custom view'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number): Promise<void> {
    setDeletingId(id);
    setError(null);
    try {
      await serverApi.deleteCustomView(id);
      setViews((current) => current.filter((view) => view.id !== id));
      onChanged?.();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not delete custom view'));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleToggleDefault(view: CustomView): Promise<void> {
    setError(null);
    try {
      await serverApi.updateCustomView(view.id, { isDefault: !view.isDefault });
      await load();
      onChanged?.();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not change the default view'));
    }
  }

  return (
    <section
      className="srv-custom-views"
      data-testid="custom-views"
      aria-labelledby="srv-custom-views-title"
    >
      <h2 id="srv-custom-views-title" className="srv-section-title">
        Custom views
      </h2>

      {error && (
        <p className="srv-error" role="alert">
          {error}
        </p>
      )}

      {loading && views.length === 0 && (
        <p className="srv-muted" role="status">
          Loading custom views…
        </p>
      )}

      {!loading && !error && views.length === 0 && (
        <p className="srv-empty">No custom views for this view.</p>
      )}

      {views.length > 0 && (
        <ul className="srv-custom-view-list" data-testid="custom-views-list">
          {views.map((view) => (
            <li
              className="srv-custom-view"
              data-testid={`custom-view-${view.id}`}
              key={view.id}
            >
              <span className="srv-custom-view-name">{view.name}</span>
              {view.shared && <span className="srv-badge srv-shared">Shared</span>}
              {view.isDefault && (
                <span className="srv-badge" data-testid={`custom-view-is-default-${view.id}`}>
                  Default
                </span>
              )}
              <div className="srv-custom-view-actions">
                <button
                  type="button"
                  className="srv-button"
                  data-testid={`custom-view-apply-${view.id}`}
                  onClick={() => onApply(view)}
                >
                  Apply
                </button>
                {view.ownerId === currentUserId && (
                  <button
                    type="button"
                    className="srv-button srv-button-danger"
                    data-testid={`custom-view-delete-${view.id}`}
                    disabled={deletingId === view.id}
                    onClick={() => setConfirmDelete(view)}
                  >
                    Delete
                  </button>
                )}
                {view.ownerId === currentUserId && (
                  <button
                    type="button"
                    className="srv-button"
                    data-testid={`custom-view-default-${view.id}`}
                    onClick={() => {
                      void handleToggleDefault(view);
                    }}
                  >
                    {view.isDefault ? 'Remove default' : 'Make it my default'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        className="srv-custom-view-form"
        onSubmit={(event) => {
          void handleSave(event);
        }}
      >
        <h3 className="srv-subsection-title">Save current view</h3>
        <label htmlFor="srv-custom-view-name">Name</label>
        <input
          id="srv-custom-view-name"
          className="srv-input"
          data-testid="custom-view-name"
          name="name"
          type="text"
          value={name}
          disabled={saving}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="srv-custom-view-options">
          <label className="srv-custom-view-check" htmlFor="srv-custom-view-shared">
            <input
              id="srv-custom-view-shared"
              data-testid="custom-view-shared"
              name="shared"
              type="checkbox"
              checked={shared}
              disabled={saving}
              onChange={(event) => setShared(event.target.checked)}
            />
            <span>Make it visible to others</span>
          </label>
          <label className="srv-custom-view-check" htmlFor="srv-custom-view-default">
            <input
              id="srv-custom-view-default"
              data-testid="custom-view-default"
              name="isDefault"
              type="checkbox"
              checked={makeDefault}
              disabled={saving}
              onChange={(event) => setMakeDefault(event.target.checked)}
            />
            <span>Make it my default</span>
          </label>
        </div>
        <button
          type="submit"
          className="srv-button srv-button-primary"
          data-testid="custom-view-save"
          disabled={saving || !name.trim()}
        >
          Save
        </button>
      </form>

      {confirmDelete !== null && (
        <ConfirmDialog
          title="Delete custom view?"
          message={`Delete the custom view "${confirmDelete.name}"? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const target = confirmDelete;
            setConfirmDelete(null);
            void handleDelete(target.id);
          }}
        />
      )}
    </section>
  );
}
