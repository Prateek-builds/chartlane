// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { GroupRow, Page, UserRow } from '../types';
import '../styles/admin.css';
import '../styles/admingroups.css';

const ADD_GROUP_FORM_ID = 'srv-group-add-form';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}

function isLdapGroup(group: GroupRow): boolean {
  return group.source.toLowerCase() === 'ldap';
}

function isLocalGroup(group: GroupRow): boolean {
  return group.source.toLowerCase() === 'local';
}

function sourceLabel(group: GroupRow): string {
  const source = group.source.toLowerCase();
  if (source === 'ldap') {
    return 'LDAP';
  }
  if (source === 'local') {
    return 'Local';
  }
  return group.source;
}

function groupList(response: GroupRow[] | Page<GroupRow>): GroupRow[] {
  return Array.isArray(response) ? response : response.items;
}

function userList(response: UserRow[] | Page<UserRow>): UserRow[] {
  return Array.isArray(response) ? response : response.items;
}

export function GroupsPage() {
  const toast = useToast();
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<GroupRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [membersGroup, setMembersGroup] = useState<GroupRow | null>(null);
  const [members, setMembers] = useState<UserRow[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersLoadFailed, setMembersLoadFailed] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [searchResults, setSearchResults] = useState<UserRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [savingMembers, setSavingMembers] = useState(false);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    try {
      const response = await serverApi.groups();
      setGroups(groupList(response));
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || creating) {
      return;
    }

    setCreating(true);
    try {
      const created = await serverApi.createGroup(name);
      setGroups((current) => [...current, created]);
      setNewName('');
      setAddOpen(false);
      toast.show(`Group "${name}" created`, 'success');
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  }

  function startRename(group: GroupRow) {
    setRenamingId(group.id);
    setRenameValue(group.name);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameValue('');
  }

  async function handleRename(event: FormEvent<HTMLFormElement>, group: GroupRow) {
    event.preventDefault();
    const name = renameValue.trim();
    if (!name || savingRename) {
      return;
    }

    setSavingRename(true);
    try {
      await serverApi.patchGroup(group.id, { name });
      setGroups((current) =>
        current.map((row) => (row.id === group.id ? { ...row, name } : row)),
      );
      cancelRename();
      toast.show(`Group renamed to "${name}"`, 'success');
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setSavingRename(false);
    }
  }

  async function handleDelete() {
    if (deleteTarget === null || deleting) {
      return;
    }

    const target = deleteTarget;
    setDeleting(true);
    try {
      await serverApi.deleteGroup(target.id);
      setGroups((current) => current.filter((group) => group.id !== target.id));
      setDeleteTarget(null);
      toast.show(`Group "${target.name}" deleted`, 'success');
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setDeleting(false);
    }
  }

  function openMembers(group: GroupRow) {
    setMembers([]);
    setMemberSearch('');
    setSearchResults([]);
    setSavingMembers(false);
    setMembersLoading(true);
    setMembersLoadFailed(false);
    setSearching(false);
    setMembersGroup(group);
  }

  function closeMembers() {
    if (savingMembers) {
      return;
    }
    setMembersGroup(null);
    setMemberSearch('');
    setSearchResults([]);
  }

  useEffect(() => {
    const group = membersGroup;
    if (group === null) {
      return;
    }

    let active = true;
    setMembersLoading(true);
    setMembersLoadFailed(false);
    setMembers([]);

    void (async () => {
      try {
        const response = await serverApi.groupMembers(group.id);
        if (active) {
          setMembers(userList(response));
        }
      } catch (error) {
        if (active) {
          setMembersLoadFailed(true);
          toast.show(errorMessage(error), 'error');
        }
      } finally {
        if (active) {
          setMembersLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [membersGroup, toast]);

  useEffect(() => {
    const group = membersGroup;
    const query = memberSearch.trim();
    if (group === null || isLdapGroup(group) || query === '') {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let active = true;
    setSearching(true);
    setSearchResults([]);

    void (async () => {
      try {
        const response = await serverApi.users({ search: query });
        if (active) {
          setSearchResults(userList(response));
        }
      } catch (error) {
        if (active) {
          toast.show(errorMessage(error), 'error');
        }
      } finally {
        if (active) {
          setSearching(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [memberSearch, membersGroup, toast]);

  function addMember(user: UserRow) {
    setMembers((current) =>
      current.some((member) => member.id === user.id) ? current : [...current, user],
    );
  }

  function removeMember(userId: number) {
    setMembers((current) => current.filter((member) => member.id !== userId));
  }

  async function handleSaveMembers() {
    if (
      membersGroup === null ||
      savingMembers ||
      membersLoading ||
      membersLoadFailed
    ) {
      return;
    }

    const group = membersGroup;
    const userIds = members.map((member) => member.id);
    setSavingMembers(true);
    try {
      await serverApi.setGroupMembers(group.id, userIds);
      setGroups((current) =>
        current.map((row) =>
          row.id === group.id ? { ...row, memberCount: userIds.length } : row,
        ),
      );
      setMembersGroup(null);
      setMemberSearch('');
      setSearchResults([]);
      toast.show(`Members of "${group.name}" saved`, 'success');
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setSavingMembers(false);
    }
  }

  const membersReadOnly = membersGroup !== null && isLdapGroup(membersGroup);
  const memberQuery = memberSearch.trim();
  const availableUsers = searchResults.filter(
    (user) => !members.some((member) => member.id === user.id),
  );

  return (
    <div className="srv-admin-page srv-groups-page">
      <div className="srv-admin-header">
        <div>
          <h1 className="srv-admin-title">Groups</h1>
          <p className="srv-admin-subtitle">
            Manage group membership and directory-backed groups.
          </p>
        </div>
        <button
          type="button"
          className="srv-btn srv-btn-primary"
          data-testid="group-add"
          onClick={() => setAddOpen(true)}
        >
          <Plus size={16} aria-hidden="true" />
          Add group
        </button>
      </div>

      <div className="srv-admin-panel">
        <table
          className="srv-admin-table srv-groups-table"
          data-testid="groups-table"
          aria-label="Groups"
          aria-busy={loading}
        >
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Source</th>
              <th scope="col">Members</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4} className="srv-groups-loading">
                  Loading groups…
                </td>
              </tr>
            ) : groups.length === 0 ? (
              <tr>
                <td colSpan={4} className="srv-groups-empty">
                  No groups yet.
                </td>
              </tr>
            ) : (
              groups.map((group) => {
                const ldap = isLdapGroup(group);
                const protectedGroup = group.name === 'All Users';
                return (
                  <tr key={group.id} data-testid={`group-row-${group.id}`}>
                    <td className="srv-group-name-cell">
                      {renamingId === group.id ? (
                        <form
                          className="srv-group-rename-form"
                          onSubmit={(event) => {
                            void handleRename(event, group);
                          }}
                        >
                          <input
                            className="srv-group-rename-input"
                            data-testid={`group-rename-input-${group.id}`}
                            aria-label={`New name for ${group.name}`}
                            value={renameValue}
                            maxLength={120}
                            required
                            autoFocus
                            onChange={(event) => setRenameValue(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') {
                                event.preventDefault();
                                cancelRename();
                              }
                            }}
                          />
                          <div className="srv-group-rename-actions">
                            <button
                              type="submit"
                              className="srv-btn srv-btn-primary"
                              data-testid={`group-rename-save-${group.id}`}
                              disabled={savingRename || renameValue.trim() === ''}
                            >
                              {savingRename ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              className="srv-btn srv-btn-quiet"
                              disabled={savingRename}
                              onClick={cancelRename}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="srv-group-name-display">
                          <span className="srv-group-name">{group.name}</span>
                          {isLocalGroup(group) ? (
                            <button
                              type="button"
                              className="srv-btn srv-btn-quiet srv-group-rename-button"
                              data-testid={`group-rename-${group.id}`}
                              onClick={() => startRename(group)}
                            >
                              <Pencil size={14} aria-hidden="true" />
                              Rename
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`srv-group-source ${
                          ldap ? 'srv-group-source-ldap' : 'srv-group-source-local'
                        }`}
                        data-testid={`group-source-${group.id}`}
                      >
                        {sourceLabel(group)}
                      </span>
                    </td>
                    <td
                      className="srv-group-member-count"
                      data-testid={`group-count-${group.id}`}
                    >
                      {group.memberCount}
                    </td>
                    <td className="srv-group-actions-cell">
                      <div className="srv-group-actions">
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet"
                          data-testid={`group-members-${group.id}`}
                          onClick={() => openMembers(group)}
                        >
                          <Users size={15} aria-hidden="true" />
                          Members
                        </button>
                        {!protectedGroup && !ldap ? (
                          <button
                            type="button"
                            className="srv-btn srv-btn-quiet srv-group-delete"
                            data-testid={`group-delete-${group.id}`}
                            onClick={() => setDeleteTarget(group)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            Delete
                          </button>
                        ) : null}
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
        <Dialog
          title="Add group"
          onClose={() => {
            if (!creating) {
              setAddOpen(false);
            }
          }}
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
                form={ADD_GROUP_FORM_ID}
                className="srv-btn srv-btn-primary"
                data-testid="group-create-submit"
                disabled={creating || newName.trim() === ''}
              >
                {creating ? 'Creating…' : 'Create group'}
              </button>
            </>
          }
        >
          <form
            id={ADD_GROUP_FORM_ID}
            className="srv-group-add-form"
            data-testid="group-add-dialog"
            onSubmit={(event) => {
              void handleCreate(event);
            }}
          >
            <label htmlFor="srv-group-add-name">Group name</label>
            <input
              id="srv-group-add-name"
              className="srv-group-add-input"
              data-testid="group-name-input"
              value={newName}
              maxLength={120}
              required
              autoFocus
              placeholder="e.g. Marketing analysts"
              onChange={(event) => setNewName(event.target.value)}
            />
          </form>
        </Dialog>
      ) : null}

      {deleteTarget !== null ? (
        <ConfirmDialog
          title="Delete group"
          message={`Delete group "${deleteTarget.name}"? This cannot be undone.`}
          confirmLabel={deleting ? 'Deleting…' : 'Delete group'}
          danger
          onCancel={() => {
            if (!deleting) {
              setDeleteTarget(null);
            }
          }}
          onConfirm={() => {
            void handleDelete();
          }}
        />
      ) : null}

      {membersGroup !== null ? (
        <Dialog
          title={`Members of ${membersGroup.name}`}
          wide
          onClose={closeMembers}
          footer={
            membersReadOnly ? (
              <button
                type="button"
                className="srv-btn srv-btn-primary"
                onClick={closeMembers}
              >
                Close
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="srv-btn srv-btn-quiet"
                  disabled={savingMembers}
                  onClick={closeMembers}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="srv-btn srv-btn-primary"
                  data-testid="group-members-save"
                  disabled={savingMembers || membersLoading || membersLoadFailed}
                  onClick={() => {
                    void handleSaveMembers();
                  }}
                >
                  {savingMembers ? 'Saving…' : 'Save'}
                </button>
              </>
            )
          }
        >
          <div className="srv-group-members" data-testid="group-members-dialog">
            {membersReadOnly ? (
              <p className="srv-group-member-note">Members come from the directory</p>
            ) : null}

            {membersLoading ? (
              <p className="srv-group-members-status">Loading members…</p>
            ) : null}
            {!membersLoading && membersLoadFailed ? (
              <p className="srv-group-members-status">Members could not be loaded.</p>
            ) : null}
            {!membersLoading &&
            !membersLoadFailed &&
            members.length === 0 ? (
              <p className="srv-group-members-status">No members.</p>
            ) : null}

            {!membersLoading && members.length > 0 ? (
              <ul className="srv-group-member-chips" aria-label="Current members">
                {members.map((member) => (
                  <li
                    className="srv-group-member-chip"
                    data-testid={`group-member-chip-${member.id}`}
                    key={member.id}
                  >
                    <span className="srv-group-member-chip-text">
                      <span className="srv-group-member-chip-name">
                        {member.displayName}
                      </span>
                      <span className="srv-group-member-chip-username">
                        {member.username}
                      </span>
                    </span>
                    {!membersReadOnly ? (
                      <button
                        type="button"
                        className="srv-group-member-chip-remove"
                        data-testid={`group-member-remove-${member.id}`}
                        aria-label={`Remove ${member.displayName}`}
                        disabled={savingMembers}
                        onClick={() => removeMember(member.id)}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {!membersReadOnly ? (
              <div className="srv-group-member-search">
                <label htmlFor="srv-group-member-search-input">Add members</label>
                <input
                  id="srv-group-member-search-input"
                  type="search"
                  className="srv-group-member-search-input"
                  data-testid="group-member-search"
                  value={memberSearch}
                  placeholder="Search by name or username"
                  autoComplete="off"
                  onChange={(event) => setMemberSearch(event.target.value)}
                />
                {memberQuery === '' ? (
                  <p className="srv-group-member-search-help">
                    Type a name or username to find users.
                  </p>
                ) : null}
                {searching ? (
                  <p className="srv-group-members-status">Searching…</p>
                ) : null}
                {!searching && memberQuery !== '' && availableUsers.length === 0 ? (
                  <p className="srv-group-members-status">No users found.</p>
                ) : null}
                {availableUsers.length > 0 ? (
                  <div className="srv-group-member-results">
                    {availableUsers.map((user) => (
                      <div className="srv-group-member-result" key={user.id}>
                        <div>
                          <div className="srv-group-member-result-name">
                            {user.displayName}
                          </div>
                          <div className="srv-group-member-result-meta">
                            {user.username}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet"
                          data-testid={`group-member-add-${user.id}`}
                          aria-label={`Add ${user.displayName}`}
                          onClick={() => addMember(user)}
                        >
                          Add
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
