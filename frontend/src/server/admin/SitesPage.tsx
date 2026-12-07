// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { SitePatch, SiteRow } from '../types';
import '../styles/adminsites.css';

const CONTENT_URL_PATTERN = /^[a-z0-9_-]+$/;

type LimitKey =
  | 'maxWorkbooks'
  | 'maxDatasources'
  | 'maxUsers'
  | 'maxContentMb';

type SiteLimits = NonNullable<SiteRow['limits']>;
type LimitValues = Record<LimitKey, string>;
type SitePatchWithLimits = SitePatch & { limits: SiteLimits };

const LIMIT_FIELDS: Array<{
  key: LimitKey;
  label: string;
  inputId: string;
  testId: string;
}> = [
  {
    key: 'maxWorkbooks',
    label: 'Max workbooks',
    inputId: 'site-limits-max-workbooks',
    testId: 'limits-max-workbooks',
  },
  {
    key: 'maxDatasources',
    label: 'Max data sources',
    inputId: 'site-limits-max-datasources',
    testId: 'limits-max-datasources',
  },
  {
    key: 'maxUsers',
    label: 'Max users',
    inputId: 'site-limits-max-users',
    testId: 'limits-max-users',
  },
  {
    key: 'maxContentMb',
    label: 'Max content size (MB)',
    inputId: 'site-limits-max-content-mb',
    testId: 'limits-max-content-mb',
  },
];

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

function siteStateLabel(state: string): string {
  if (state.length === 0) {
    return 'Unknown';
  }
  return state.charAt(0).toUpperCase() + state.slice(1);
}

function siteLimitsSummary(site: SiteRow): string {
  const limits = site.limits;
  if (!limits) {
    return 'No limits';
  }

  const parts: string[] = [];
  if (typeof limits.maxWorkbooks === 'number') {
    parts.push(`Workbooks ${limits.maxWorkbooks}`);
  }
  if (typeof limits.maxDatasources === 'number') {
    parts.push(`Data sources ${limits.maxDatasources}`);
  }
  if (typeof limits.maxUsers === 'number') {
    parts.push(`Users ${limits.maxUsers}`);
  }
  if (typeof limits.maxContentMb === 'number') {
    parts.push(`Content size ${limits.maxContentMb} MB`);
  }

  return parts.length > 0 ? parts.join(', ') : 'No limits';
}

function formatLimitValue(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function emptyLimitValues(): LimitValues {
  return {
    maxWorkbooks: '',
    maxDatasources: '',
    maxUsers: '',
    maxContentMb: '',
  };
}

function limitValuesForSite(site: SiteRow): LimitValues {
  const limits = site.limits;
  return {
    maxWorkbooks: formatLimitValue(limits?.maxWorkbooks),
    maxDatasources: formatLimitValue(limits?.maxDatasources),
    maxUsers: formatLimitValue(limits?.maxUsers),
    maxContentMb: formatLimitValue(limits?.maxContentMb),
  };
}

function parseLimit(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    !Number.isInteger(parsed) ||
    parsed < 1
  ) {
    return undefined;
  }
  return parsed;
}

export function SitesPage() {
  const { show } = useToast();
  const { me } = useSession();
  const isServerAdmin = me?.user.serverAdmin === true;
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [contentUrl, setContentUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SiteRow | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [limitsSite, setLimitsSite] = useState<SiteRow | null>(null);
  const [limitValues, setLimitValues] = useState<LimitValues>(() =>
    emptyLimitValues(),
  );
  const [limitsError, setLimitsError] = useState('');
  const [savingLimits, setSavingLimits] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<SiteRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadSites = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await serverApi.sites();
      setSites(rows);
    } catch (error) {
      setSites([]);
      show(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    void loadSites();
  }, [loadSites]);

  function closeAdd(): void {
    setAddOpen(false);
    setName('');
    setContentUrl('');
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const nextName = name.trim();
    const nextContentUrl = contentUrl.trim();

    if (nextName.length === 0) {
      show('Name is required.', 'error');
      return;
    }
    if (!CONTENT_URL_PATTERN.test(nextContentUrl)) {
      show(
        'Content URL may contain only lowercase letters, digits, hyphens and underscores.',
        'error',
      );
      return;
    }

    setCreating(true);
    try {
      const created = await serverApi.createSite({
        name: nextName,
        contentUrl: nextContentUrl,
      });
      setSites((current) => [...current, created]);
      closeAdd();
      show('Site created.', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  }

  function openRename(site: SiteRow): void {
    setEditing(site);
    setRenameName(site.name);
  }

  function closeRename(): void {
    setEditing(null);
    setRenameName('');
  }

  async function handleRename(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (editing === null) {
      return;
    }
    const nextName = renameName.trim();
    if (nextName.length === 0) {
      show('Name is required.', 'error');
      return;
    }

    const site = editing;
    setRenaming(true);
    try {
      const updated = await serverApi.patchSite(site.id, { name: nextName });
      setSites((current) =>
        current.map((row) => (row.id === updated.id ? updated : row)),
      );
      closeRename();
      show('Site renamed.', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setRenaming(false);
    }
  }

  function openLimits(site: SiteRow): void {
    setLimitsSite(site);
    setLimitValues(limitValuesForSite(site));
    setLimitsError('');
  }

  function closeLimits(): void {
    setLimitsSite(null);
    setLimitValues(emptyLimitValues());
    setLimitsError('');
  }

  async function handleLimitsSave(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (limitsSite === null || savingLimits) {
      return;
    }

    const parsedLimits: SiteLimits = {
      maxWorkbooks: null,
      maxDatasources: null,
      maxUsers: null,
      maxContentMb: null,
    };

    for (const field of LIMIT_FIELDS) {
      const parsedValue = parseLimit(limitValues[field.key]);
      if (parsedValue === undefined) {
        setLimitsError(
          `${field.label} must be a whole number greater than or equal to 1, or left empty for unlimited.`,
        );
        return;
      }
      parsedLimits[field.key] = parsedValue;
    }

    const site = limitsSite;
    const patch: SitePatchWithLimits = { limits: parsedLimits };
    setLimitsError('');
    setSavingLimits(true);
    try {
      await serverApi.patchSite(site.id, patch);
      await loadSites();
      closeLimits();
      show('Site limits saved.', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setSavingLimits(false);
    }
  }

  async function handleToggle(site: SiteRow): Promise<void> {
    const suspended = site.state.toLowerCase() === 'suspended';
    const nextState = suspended ? 'active' : 'suspended';
    setBusyId(site.id);
    try {
      const updated = await serverApi.patchSite(site.id, { state: nextState });
      setSites((current) =>
        current.map((row) => (row.id === updated.id ? updated : row)),
      );
      show(suspended ? 'Site activated.' : 'Site suspended.', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(): Promise<void> {
    if (deleting === null || deleteBusy) {
      return;
    }
    const site = deleting;
    setDeleteBusy(true);
    try {
      await serverApi.deleteSite(site.id);
      setSites((current) => current.filter((row) => row.id !== site.id));
      setDeleting(null);
      show('Site deleted.', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <section className="srv-sites-page" aria-labelledby="srv-sites-title">
      <header className="srv-sites-header">
        <div>
          <h1 className="srv-sites-title" id="srv-sites-title">
            Sites
          </h1>
          <p className="srv-sites-subtitle">
            Manage server sites, their content URLs and availability.
          </p>
        </div>
        <button
          type="button"
          className="srv-btn srv-btn-primary"
          data-testid="site-add"
          aria-haspopup="dialog"
          onClick={() => setAddOpen(true)}
        >
          Add site
        </button>
      </header>

      <div className="srv-sites-table-wrap">
        <table
          className="srv-sites-table"
          data-testid="sites-table"
          aria-label="Sites"
        >
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Content URL</th>
              <th scope="col">State</th>
              <th scope="col">Limits</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className="srv-sites-empty" colSpan={5}>
                  Loading sites…
                </td>
              </tr>
            ) : sites.length === 0 ? (
              <tr>
                <td className="srv-sites-empty" colSpan={5}>
                  No sites found.
                </td>
              </tr>
            ) : (
              sites.map((site) => {
                const normalizedState = site.state.toLowerCase();
                const suspended = normalizedState === 'suspended';
                const busy = busyId === site.id;
                const stateClass =
                  normalizedState === 'active'
                    ? 'srv-site-state-active'
                    : suspended
                      ? 'srv-site-state-suspended'
                      : 'srv-site-state-unknown';

                return (
                  <tr key={site.id} data-testid={`site-row-${site.id}`}>
                    <td>
                      <span className="srv-site-name">{site.name}</span>
                    </td>
                    <td>
                      <code className="srv-site-content-url">{site.contentUrl}</code>
                    </td>
                    <td>
                      <span
                        className={`srv-site-state ${stateClass}`}
                        data-testid={`site-state-${site.id}`}
                      >
                        {siteStateLabel(site.state)}
                      </span>
                    </td>
                    <td
                      className="srv-site-limits"
                      data-testid={`site-limits-summary-${site.id}`}
                    >
                      {siteLimitsSummary(site)}
                    </td>
                    <td>
                      <div className="srv-site-row-actions">
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet srv-sites-action"
                          data-testid={`site-rename-${site.id}`}
                          onClick={() => openRename(site)}
                        >
                          Rename
                        </button>
                        {isServerAdmin ? (
                          <button
                            type="button"
                            className="srv-btn srv-btn-quiet srv-sites-action"
                            data-testid={`site-limits-${site.id}`}
                            aria-haspopup="dialog"
                            onClick={() => openLimits(site)}
                          >
                            Limits
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet srv-sites-action"
                          data-testid={`site-toggle-${site.id}`}
                          disabled={busy}
                          onClick={() => {
                            void handleToggle(site);
                          }}
                        >
                          {busy ? 'Working…' : suspended ? 'Activate' : 'Suspend'}
                        </button>
                        {site.contentUrl !== 'default' ? (
                          <button
                            type="button"
                            className="srv-btn srv-btn-quiet srv-sites-action srv-site-delete"
                            data-testid={`site-delete-${site.id}`}
                            onClick={() => setDeleting(site)}
                          >
                            Delete
                          </button>
                        ) : (
                          <span className="srv-site-default-note">Default site</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {addOpen ? (
        <Dialog title="Add site" onClose={closeAdd}>
          <div className="srv-site-dialog" data-testid="site-add-dialog">
            <form
              className="srv-site-form"
              data-testid="site-add-form"
              noValidate
              onSubmit={(event) => {
                void handleCreate(event);
              }}
            >
              <div className="srv-site-field">
                <label htmlFor="site-add-name">Name</label>
                <input
                  id="site-add-name"
                  data-testid="site-name"
                  value={name}
                  required
                  autoFocus
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="srv-site-field">
                <label htmlFor="site-add-content-url">Content URL</label>
                <input
                  id="site-add-content-url"
                  data-testid="site-content-url"
                  value={contentUrl}
                  required
                  pattern="[a-z0-9_-]+"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-describedby="site-add-content-url-hint"
                  onChange={(event) => setContentUrl(event.target.value)}
                />
                <p className="srv-site-hint" id="site-add-content-url-hint">
                  Use lowercase letters, digits, hyphens and underscores only.
                </p>
              </div>
              <div className="srv-site-form-actions">
                <button
                  type="button"
                  className="srv-btn srv-btn-quiet"
                  onClick={closeAdd}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="srv-btn srv-btn-primary"
                  data-testid="site-create"
                  disabled={creating}
                >
                  {creating ? 'Creating…' : 'Create site'}
                </button>
              </div>
            </form>
          </div>
        </Dialog>
      ) : null}

      {editing !== null ? (
        <Dialog title="Rename site" onClose={closeRename}>
          <div className="srv-site-dialog" data-testid="site-rename-dialog">
            <form
              className="srv-site-form"
              data-testid="site-rename-form"
              noValidate
              onSubmit={(event) => {
                void handleRename(event);
              }}
            >
              <div className="srv-site-field">
                <label htmlFor="site-rename-name">Site name</label>
                <input
                  id="site-rename-name"
                  data-testid="site-rename-name"
                  value={renameName}
                  required
                  autoFocus
                  autoComplete="off"
                  onChange={(event) => setRenameName(event.target.value)}
                />
              </div>
              <div className="srv-site-form-actions">
                <button
                  type="button"
                  className="srv-btn srv-btn-quiet"
                  onClick={closeRename}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="srv-btn srv-btn-primary"
                  data-testid="site-rename-save"
                  disabled={renaming}
                >
                  {renaming ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </Dialog>
      ) : null}

      {limitsSite !== null ? (
        <Dialog title="Site limits" onClose={closeLimits}>
          <div className="srv-site-dialog" data-testid="site-limits-dialog">
            <form
              className="srv-site-form"
              data-testid="limits-form"
              noValidate
              onSubmit={(event) => {
                void handleLimitsSave(event);
              }}
            >
              <p className="srv-site-hint" id="site-limits-hint">
                Set limits for {limitsSite.name}. Leave a field empty for unlimited.
              </p>
              {LIMIT_FIELDS.map((field) => (
                <div className="srv-site-field" key={field.key}>
                  <label htmlFor={field.inputId}>{field.label}</label>
                  <input
                    id={field.inputId}
                    name={field.key}
                    data-testid={field.testId}
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus={field.key === 'maxWorkbooks'}
                    value={limitValues[field.key]}
                    disabled={savingLimits}
                    aria-describedby={
                      limitsError.length > 0
                        ? 'site-limits-hint site-limits-error'
                        : 'site-limits-hint'
                    }
                    onChange={(event) => {
                      const value = event.target.value;
                      setLimitValues((current) => ({
                        ...current,
                        [field.key]: value,
                      }));
                      setLimitsError('');
                    }}
                  />
                </div>
              ))}
              {limitsError.length > 0 ? (
                <p
                  className="srv-site-hint srv-site-limits-error"
                  id="site-limits-error"
                  data-testid="limits-error"
                  role="alert"
                >
                  {limitsError}
                </p>
              ) : null}
              <div className="srv-site-form-actions">
                <button
                  type="button"
                  className="srv-btn srv-btn-quiet"
                  onClick={closeLimits}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="srv-btn srv-btn-primary"
                  data-testid="limits-save"
                  disabled={savingLimits}
                >
                  {savingLimits ? 'Saving…' : 'Save limits'}
                </button>
              </div>
            </form>
          </div>
        </Dialog>
      ) : null}

      {deleting !== null ? (
        <ConfirmDialog
          title="Delete site"
          message={`Delete "${deleting.name}"? This cannot be undone.`}
          confirmLabel={deleteBusy ? 'Deleting…' : 'Delete'}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            void handleDelete();
          }}
        />
      ) : null}
    </section>
  );
}
