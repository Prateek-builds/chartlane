// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { UserRow } from '../types';

const SEARCH_DEBOUNCE_MS = 300;
const DEFAULT_SITE_ROLE = 'Viewer';

// Role names accepted by the administration API, ordered from least to most
// privileged. ServerAdministrator is additionally restricted in the UI.
const SITE_ROLES = [
  'Unlicensed',
  'Viewer',
  'Explorer',
  'ExplorerCanPublish',
  'Creator',
  'SiteAdministratorExplorer',
  'SiteAdministratorCreator',
  'ServerAdministrator',
] as const;

interface UserDraft {
  siteRole: string;
  active: boolean;
}

interface AddUserForm {
  username: string;
  displayName: string;
  email: string;
  password: string;
  siteRole: string;
}

function emptyAddUserForm(): AddUserForm {
  return {
    username: '',
    displayName: '',
    email: '',
    password: '',
    siteRole: DEFAULT_SITE_ROLE,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'The request failed';
}

export function UsersPage() {
  const { me } = useSession();
  const { show } = useToast();
  const searchId = useId();
  const addFormId = useId();
  const loadVersionRef = useRef(0);

  const [users, setUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<number, UserDraft>>({});
  const [saving, setSaving] = useState<Record<number, boolean>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState<AddUserForm>(emptyAddUserForm);
  const [creating, setCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const serverAdmin = me?.user.serverAdmin === true;

  const loadUsers = useCallback(
    async (userSearch: string): Promise<void> => {
      const version = ++loadVersionRef.current;
      setLoading(true);

      try {
        const rows = await serverApi.users({ search: userSearch });
        if (version !== loadVersionRef.current) {
          return;
        }
        setUsers(rows);
        setDrafts({});
      } catch (error: unknown) {
        if (version === loadVersionRef.current) {
          setUsers([]);
          show(errorMessage(error), 'error');
        }
      } finally {
        if (version === loadVersionRef.current) {
          setLoading(false);
        }
      }
    },
    [show],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    void loadUsers(debouncedSearch);
  }, [debouncedSearch, loadUsers]);

  const clearDraft = (id: number): void => {
    setDrafts((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const updateDraft = (user: UserRow, patch: Partial<UserDraft>): void => {
    setDrafts((current) => {
      const previous = current[user.id] ?? {
        siteRole: user.siteRole,
        active: user.active,
      };
      return {
        ...current,
        [user.id]: { ...previous, ...patch },
      };
    });
  };

  const saveUser = async (user: UserRow): Promise<void> => {
    const draft = drafts[user.id];
    if (draft === undefined || saving[user.id] === true) {
      return;
    }

    setSaving((current) => ({ ...current, [user.id]: true }));

    try {
      const patch = {
        siteRole: draft.siteRole,
        active: draft.active,
      };
      await serverApi.patchUser(user.id, patch);
      setUsers((current) =>
        current.map((row) =>
          row.id === user.id ? { ...row, ...patch } : row,
        ),
      );
      clearDraft(user.id);
      show('User updated', 'success');
    } catch (error: unknown) {
      show(errorMessage(error), 'error');
    } finally {
      setSaving((current) => {
        const next = { ...current };
        delete next[user.id];
        return next;
      });
    }
  };

  const updateAddForm = (patch: Partial<AddUserForm>): void => {
    setAddForm((current) => ({ ...current, ...patch }));
  };

  const createUser = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (creating) {
      return;
    }

    const username = addForm.username.trim();
    const displayName = addForm.displayName.trim();
    const email = addForm.email.trim();

    if (!username || !displayName || !email || !addForm.password) {
      show('Username, display name, email and password are required', 'error');
      return;
    }

    setCreating(true);

    try {
      await serverApi.createUser({
        username,
        displayName,
        email,
        password: addForm.password,
        siteRole: addForm.siteRole,
      });
      setAddOpen(false);
      setAddForm(emptyAddUserForm());
      show('User created', 'success');
      await loadUsers(debouncedSearch);
    } catch (error: unknown) {
      show(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  };

  const deleteUser = async (): Promise<void> => {
    const target = deleteTarget;
    if (target === null || deleting) {
      return;
    }

    setDeleting(true);

    try {
      await serverApi.deleteUser(target.id);
      setUsers((current) => current.filter((user) => user.id !== target.id));
      clearDraft(target.id);
      setDeleteTarget(null);
      show(`User ${target.username} deleted`, 'success');
    } catch (error: unknown) {
      show(errorMessage(error), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const roleDisabled = (role: string): boolean =>
    role === 'ServerAdministrator' && !serverAdmin;

  return (
    <section className="srv-admin-page" aria-labelledby="srv-admin-users-title">
      <div className="srv-admin-header">
        <div>
          <h1 className="srv-admin-heading" id="srv-admin-users-title">
            Users
          </h1>
          <p className="srv-admin-subtitle">
            Manage site roles, account access and user details.
          </p>
        </div>
        <div className="srv-admin-actions">
          <label className="srv-admin-search" htmlFor={searchId}>
            <span>Search users</span>
            <input
              id={searchId}
              className="srv-admin-input srv-admin-search-input"
              type="search"
              data-testid="user-search"
              value={search}
              placeholder="Name, username or email"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="srv-btn srv-btn-primary srv-admin-add"
            data-testid="user-add"
            onClick={() => {
              setAddForm(emptyAddUserForm());
              setAddOpen(true);
            }}
          >
            Add user
          </button>
        </div>
      </div>

      <div className="srv-admin-table-wrap">
        <table
          className="srv-admin-table"
          data-testid="users-table"
          aria-busy={loading}
        >
          <thead>
            <tr>
              <th scope="col">Username</th>
              <th scope="col">Display name</th>
              <th scope="col">Email</th>
              <th scope="col">Site role</th>
              <th scope="col">Active</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const draft = drafts[user.id] ?? {
                siteRole: user.siteRole,
                active: user.active,
              };
              const changed =
                draft.siteRole !== user.siteRole || draft.active !== user.active;
              const rowSaving = saving[user.id] === true;

              return (
                <tr key={user.id} data-testid={`user-row-${user.id}`}>
                  <td>
                    <div className="srv-admin-username">{user.username}</div>
                    <div className="srv-admin-muted">{user.authSource}</div>
                  </td>
                  <td>{user.displayName}</td>
                  <td>{user.email ?? '—'}</td>
                  <td>
                    <select
                      className="srv-admin-input srv-admin-role"
                      data-testid={`user-role-${user.id}`}
                      aria-label={`Site role for ${user.username}`}
                      value={draft.siteRole}
                      disabled={rowSaving}
                      onChange={(event) =>
                        updateDraft(user, { siteRole: event.target.value })
                      }
                    >
                      {SITE_ROLES.map((role) => (
                        <option
                          key={role}
                          value={role}
                          disabled={roleDisabled(role)}
                        >
                          {role}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="srv-admin-active"
                      type="checkbox"
                      data-testid={`user-active-${user.id}`}
                      aria-label={`${user.username} active`}
                      checked={draft.active}
                      disabled={rowSaving}
                      onChange={(event) =>
                        updateDraft(user, { active: event.target.checked })
                      }
                    />
                  </td>
                  <td>
                    <div className="srv-admin-row-actions">
                      {changed ? (
                        <button
                          type="button"
                          className="srv-btn srv-btn-primary srv-admin-save"
                          data-testid="user-save"
                          disabled={rowSaving}
                          onClick={() => {
                            void saveUser(user);
                          }}
                        >
                          {rowSaving ? 'Saving…' : 'Save'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="srv-btn srv-btn-quiet srv-admin-delete"
                        data-testid={`user-delete-${user.id}`}
                        aria-label={`Delete ${user.username}`}
                        disabled={rowSaving}
                        onClick={() => setDeleteTarget(user)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {loading && users.length === 0 ? (
              <tr>
                <td className="srv-admin-status" colSpan={6}>
                  Loading users…
                </td>
              </tr>
            ) : null}
            {!loading && users.length === 0 ? (
              <tr>
                <td className="srv-admin-status" colSpan={6}>
                  No users found
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {addOpen ? (
        <Dialog
          title="Add user"
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <button
                type="button"
                className="srv-btn srv-btn-quiet"
                disabled={creating}
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                form={addFormId}
                className="srv-btn srv-btn-primary"
                data-testid="user-create"
                disabled={creating}
              >
                {creating ? 'Creating…' : 'Create user'}
              </button>
            </>
          }
        >
          <form
            id={addFormId}
            className="srv-admin-form"
            data-testid="user-add-form"
            onSubmit={(event) => {
              void createUser(event);
            }}
          >
            <label className="srv-admin-field">
              <span>Username</span>
              <input
                className="srv-admin-input"
                data-testid="user-add-username"
                value={addForm.username}
                autoComplete="off"
                required
                disabled={creating}
                onChange={(event) =>
                  updateAddForm({ username: event.target.value })
                }
              />
            </label>
            <label className="srv-admin-field">
              <span>Display name</span>
              <input
                className="srv-admin-input"
                data-testid="user-add-display-name"
                value={addForm.displayName}
                autoComplete="off"
                required
                disabled={creating}
                onChange={(event) =>
                  updateAddForm({ displayName: event.target.value })
                }
              />
            </label>
            <label className="srv-admin-field">
              <span>Email</span>
              <input
                className="srv-admin-input"
                type="email"
                data-testid="user-add-email"
                value={addForm.email}
                autoComplete="off"
                required
                disabled={creating}
                onChange={(event) =>
                  updateAddForm({ email: event.target.value })
                }
              />
            </label>
            <label className="srv-admin-field">
              <span>Password</span>
              <input
                className="srv-admin-input"
                type="password"
                data-testid="user-add-password"
                value={addForm.password}
                autoComplete="new-password"
                required
                disabled={creating}
                onChange={(event) =>
                  updateAddForm({ password: event.target.value })
                }
              />
            </label>
            <label className="srv-admin-field">
              <span>Site role</span>
              <select
                className="srv-admin-input"
                data-testid="user-add-role"
                value={addForm.siteRole}
                disabled={creating}
                onChange={(event) =>
                  updateAddForm({ siteRole: event.target.value })
                }
              >
                {SITE_ROLES.map((role) => (
                  <option key={role} value={role} disabled={roleDisabled(role)}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
          </form>
        </Dialog>
      ) : null}

      {deleteTarget !== null ? (
        <ConfirmDialog
          title="Delete user"
          message={`Delete ${deleteTarget.username}? This action cannot be undone.`}
          confirmLabel={deleting ? 'Deleting…' : 'Delete user'}
          danger
          onCancel={() => {
            if (!deleting) {
              setDeleteTarget(null);
            }
          }}
          onConfirm={() => {
            void deleteUser();
          }}
        />
      ) : null}
    </section>
  );
}
