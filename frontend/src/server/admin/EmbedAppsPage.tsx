// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import type { ConnectedApp } from '../embed/api';
import { ApiError, serverApi } from '../serverApi';
import { useSession } from '../session';
import '../styles/embedadmin.css';

interface SecretView {
  appId: string;
  appName: string;
  value: string;
}

interface PendingAction {
  kind: 'rotate' | 'delete';
  app: ConnectedApp;
}

function parseDomainLines(value: string): string[] {
  return value
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function domainsToText(domains: string[]): string {
  return domains.join('\n');
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

function formatLastUsed(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function EmbedAppsPage() {
  const { me } = useSession();
  const isAdmin = me?.isAdmin === true;

  const [apps, setApps] = useState<ConnectedApp[]>([]);
  const [siteDomains, setSiteDomains] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [domainsInput, setDomainsInput] = useState('');
  const [creating, setCreating] = useState(false);

  const [secret, setSecret] = useState<SecretView | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [savingSite, setSavingSite] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError('');

    try {
      const [nextApps, nextDomains] = await Promise.all([
        serverApi.embedApps(),
        serverApi.embedDomains(),
      ]);
      setApps(nextApps);
      setSiteDomains(domainsToText(nextDomains.allowedDomains));
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      void load();
    }
  }, [isAdmin, load]);

  function openAddDialog(): void {
    setName('');
    setDomainsInput('');
    setError('');
    setAddOpen(true);
  }

  async function handleCreate(): Promise<void> {
    if (creating) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setError('Name is required');
      return;
    }

    setCreating(true);
    setError('');

    try {
      const created = await serverApi.createEmbedApp(
        trimmedName,
        parseDomainLines(domainsInput),
      );
      setApps((current) => [
        ...current.filter((app) => app.id !== created.id),
        created,
      ]);
      setSecret(
        created.secret === undefined
          ? null
          : {
              appId: created.id,
              appName: created.name,
              value: created.secret,
            },
      );
      setAddOpen(false);
      setName('');
      setDomainsInput('');
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setCreating(false);
    }
  }

  async function handleEnabledChange(
    app: ConnectedApp,
    enabled: boolean,
  ): Promise<void> {
    setError('');
    setApps((current) =>
      current.map((item) =>
        item.id === app.id ? { ...item, enabled } : item,
      ),
    );

    try {
      const updated = await serverApi.patchEmbedApp(app.id, { enabled });
      setApps((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (patchError) {
      setApps((current) =>
        current.map((item) =>
          item.id === app.id ? { ...item, enabled: app.enabled } : item,
        ),
      );
      setError(errorMessage(patchError));
    }
  }

  async function handleConfirmAction(): Promise<void> {
    const action = pendingAction;
    if (action === null) {
      return;
    }

    setPendingAction(null);
    setError('');

    try {
      if (action.kind === 'rotate') {
        const result = await serverApi.rotateEmbedSecret(action.app.id);
        setSecret({
          appId: action.app.id,
          appName: action.app.name,
          value: result.secret,
        });
      } else {
        await serverApi.deleteEmbedApp(action.app.id);
        setApps((current) =>
          current.filter((app) => app.id !== action.app.id),
        );
        setSecret((current) =>
          current !== null && current.appId === action.app.id ? null : current,
        );
      }
    } catch (actionError) {
      setError(errorMessage(actionError));
    }
  }

  async function handleCopySecret(): Promise<void> {
    if (secret === null) {
      return;
    }

    setError('');
    try {
      if (navigator.clipboard === undefined) {
        setError('Clipboard is not available');
        return;
      }
      await navigator.clipboard.writeText(secret.value);
    } catch (copyError) {
      setError(errorMessage(copyError));
    }
  }

  async function handleSaveSiteDomains(): Promise<void> {
    if (savingSite) {
      return;
    }

    setSavingSite(true);
    setError('');

    try {
      const result = await serverApi.setEmbedDomains(
        parseDomainLines(siteDomains),
      );
      setSiteDomains(domainsToText(result.allowedDomains));
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSavingSite(false);
    }
  }

  if (!isAdmin) {
    return (
      <div className="srv-embed-forbidden" data-testid="embed-forbidden">
        Administrator required
      </div>
    );
  }

  return (
    <section
      className="srv-embed-page"
      data-testid="embed-page"
      aria-labelledby="srv-embed-title"
    >
      <h1 className="srv-embed-title" id="srv-embed-title">
        Connected apps
      </h1>
      <p className="srv-embed-intro">
        Manage the applications that can authenticate and display embedded
        ChartLane content.
      </p>

      {error.length > 0 ? (
        <p
          className="srv-embed-error"
          data-testid="embed-error"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="srv-embed-loading" role="status">
          Loading connected apps…
        </p>
      ) : null}

      <div className="srv-embed-toolbar">
        <button
          type="button"
          className="srv-btn srv-btn-primary"
          data-testid="embed-add"
          disabled={loading}
          onClick={openAddDialog}
        >
          Add app
        </button>
      </div>

      {secret !== null ? (
        <section
          className="srv-embed-secret"
          data-testid="embed-secret"
          aria-labelledby="srv-embed-secret-title"
        >
          <h2 className="srv-embed-secret-title" id="srv-embed-secret-title">
            Secret for {secret.appName}
          </h2>
          <p className="srv-embed-secret-note">
            Copy it now: it is shown only once
          </p>
          <code className="srv-embed-secret-value">{secret.value}</code>
          <div className="srv-embed-secret-actions">
            <button
              type="button"
              className="srv-btn srv-btn-primary"
              data-testid="embed-secret-copy"
              onClick={() => {
                void handleCopySecret();
              }}
            >
              Copy
            </button>
            <button
              type="button"
              className="srv-btn srv-btn-quiet"
              data-testid="embed-secret-dismiss"
              onClick={() => setSecret(null)}
            >
              Dismiss
            </button>
          </div>
        </section>
      ) : null}

      <div className="srv-embed-table-wrap">
        <table
          className="srv-embed-table"
          data-testid="embed-apps"
          aria-label="Connected apps"
        >
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Allowed domains</th>
              <th scope="col">Enabled</th>
              <th scope="col">Last used</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {apps.map((app) => (
              <tr key={app.id}>
                <th className="srv-embed-name" scope="row">
                  {app.name}
                </th>
                <td className="srv-embed-domains">
                  {app.allowedDomains.length > 0
                    ? app.allowedDomains.join(', ')
                    : '—'}
                </td>
                <td className="srv-embed-enabled">
                  <input
                    type="checkbox"
                    data-testid={`embed-enabled-${app.id}`}
                    aria-label={`Enabled for ${app.name}`}
                    checked={app.enabled}
                    onChange={(event) => {
                      void handleEnabledChange(app, event.target.checked);
                    }}
                  />
                </td>
                <td className="srv-embed-last-used">
                  {app.lastUsedAt === null ? (
                    'never'
                  ) : (
                    <time dateTime={app.lastUsedAt}>
                      {formatLastUsed(app.lastUsedAt)}
                    </time>
                  )}
                </td>
                <td>
                  <div className="srv-embed-row-actions">
                    <button
                      type="button"
                      className="srv-btn srv-btn-quiet"
                      data-testid={`embed-rotate-${app.id}`}
                      onClick={() =>
                        setPendingAction({ kind: 'rotate', app })
                      }
                    >
                      Rotate secret
                    </button>
                    <button
                      type="button"
                      className="srv-btn srv-btn-danger"
                      data-testid={`embed-delete-${app.id}`}
                      onClick={() =>
                        setPendingAction({ kind: 'delete', app })
                      }
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {apps.length === 0 ? (
              <tr>
                <td className="srv-embed-empty" colSpan={5}>
                  {loading
                    ? 'Loading connected apps…'
                    : 'No connected apps yet.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <section
        className="srv-embed-site"
        aria-labelledby="srv-embed-site-title"
      >
        <h2 className="srv-embed-site-title" id="srv-embed-site-title">
          Site allowed domains
        </h2>
        <p className="srv-embed-site-note">
          These origins may embed ChartLane pages (<code>frame-ancestors</code>).
          Enter one origin per line.
        </p>
        <div className="srv-embed-site-form">
          <div className="srv-embed-field">
            <label htmlFor="srv-embed-site-domains-input">
              Allowed origins
            </label>
            <textarea
              id="srv-embed-site-domains-input"
              data-testid="embed-site-domains"
              rows={5}
              value={siteDomains}
              spellCheck={false}
              onChange={(event) => setSiteDomains(event.target.value)}
            />
          </div>
          <div className="srv-embed-site-actions">
            <button
              type="button"
              className="srv-btn srv-btn-primary"
              data-testid="embed-site-save"
              disabled={loading || savingSite}
              onClick={() => {
                void handleSaveSiteDomains();
              }}
            >
              {savingSite ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </section>

      {addOpen ? (
        <Dialog
          title="Add connected app"
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <button
                type="button"
                className="srv-btn srv-btn-quiet"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="srv-btn srv-btn-primary"
                data-testid="embed-create"
                disabled={creating || name.trim().length === 0}
                onClick={() => {
                  void handleCreate();
                }}
              >
                {creating ? 'Creating…' : 'Create app'}
              </button>
            </>
          }
        >
          <div className="srv-embed-form">
            <div className="srv-embed-field">
              <label htmlFor="srv-embed-name-input">Name</label>
              <input
                id="srv-embed-name-input"
                data-testid="embed-name"
                type="text"
                autoComplete="off"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="srv-embed-field">
              <label htmlFor="srv-embed-domains-textarea">
                Allowed domains (one origin per line)
              </label>
              <textarea
                id="srv-embed-domains-textarea"
                data-testid="embed-domains-input"
                rows={6}
                value={domainsInput}
                spellCheck={false}
                onChange={(event) => setDomainsInput(event.target.value)}
              />
            </div>
          </div>
        </Dialog>
      ) : null}

      {pendingAction !== null ? (
        <ConfirmDialog
          title={
            pendingAction.kind === 'rotate'
              ? 'Rotate secret'
              : 'Delete connected app'
          }
          message={
            pendingAction.kind === 'rotate'
              ? `Rotate the secret for ${pendingAction.app.name}? The current secret will stop working.`
              : `Delete ${pendingAction.app.name}? This cannot be undone.`
          }
          confirmLabel={
            pendingAction.kind === 'rotate' ? 'Rotate secret' : 'Delete'
          }
          danger={pendingAction.kind === 'delete'}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => {
            void handleConfirmAction();
          }}
        />
      ) : null}
    </section>
  );
}
