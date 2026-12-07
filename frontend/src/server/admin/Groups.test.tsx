// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { GroupRow, UserRow } from '../types';
import { GroupsPage } from './GroupsPage';

const toast = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock('../serverApi', () => ({
  serverApi: {
    groups: vi.fn(),
    createGroup: vi.fn(),
    patchGroup: vi.fn(),
    deleteGroup: vi.fn(),
    groupMembers: vi.fn(),
    users: vi.fn(),
    setGroupMembers: vi.fn(),
  },
}));

vi.mock('../components/Toast', () => ({ useToast: () => toast }));

vi.mock('../components/Dialog', () => ({
  Dialog: ({ title, children, footer }: {
    title: string;
    children: ReactNode;
    footer?: ReactNode;
  }) => (
    <div role="dialog" aria-label={title}>
      {children}
      {footer}
    </div>
  ),
}));

const localGroup: GroupRow = { id: 1, name: 'Analysts', source: 'local', memberCount: 1 };
const ldapGroup: GroupRow = { id: 2, name: 'Directory', source: 'LDAP', memberCount: 4 };

function user(id: number, username: string, displayName: string): UserRow {
  return {
    id,
    username,
    displayName,
    email: null,
    siteRole: 'Viewer',
    active: true,
    authSource: 'local',
    lastLogin: null,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(serverApi.groups).mockResolvedValue([]);
});

describe('GroupsPage', () => {
  it('renders groups with source labels and source-appropriate actions', async () => {
    vi.mocked(serverApi.groups).mockResolvedValue([localGroup, ldapGroup]);
    render(<GroupsPage />);

    expect(await screen.findByTestId('group-row-1')).toHaveTextContent('Analysts');
    expect(screen.getByTestId('group-source-1')).toHaveTextContent('Local');
    expect(screen.getByTestId('group-source-2')).toHaveTextContent('LDAP');
    expect(screen.getByTestId('group-count-2')).toHaveTextContent('4');
    expect(screen.getByTestId('group-delete-1')).toBeInTheDocument();
    expect(screen.queryByTestId('group-delete-2')).not.toBeInTheDocument();
    expect(serverApi.groups).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state when there are no groups', async () => {
    render(<GroupsPage />);

    expect(await screen.findByText('No groups yet.')).toBeInTheDocument();
    expect(screen.getByTestId('groups-table')).toHaveAttribute('aria-busy', 'false');
  });

  it('creates a trimmed group name and adds the returned group', async () => {
    const created: GroupRow = { id: 3, name: 'Marketing', source: 'local', memberCount: 0 };
    vi.mocked(serverApi.createGroup).mockResolvedValue(created);
    render(<GroupsPage />);
    await screen.findByText('No groups yet.');

    fireEvent.click(screen.getByTestId('group-add'));
    fireEvent.change(screen.getByTestId('group-name-input'), {
      target: { value: '  Marketing  ' },
    });
    fireEvent.submit(screen.getByTestId('group-add-dialog'));

    await waitFor(() => expect(serverApi.createGroup).toHaveBeenCalledWith('Marketing'));
    expect(await screen.findByTestId('group-row-3')).toHaveTextContent('Marketing');
    expect(toast.show).toHaveBeenCalledWith('Group "Marketing" created', 'success');
  });

  it('searches for a member and saves the complete membership list', async () => {
    const alice = user(10, 'alice', 'Alice Adams');
    const bob = user(11, 'bob', 'Bob Brown');
    vi.mocked(serverApi.groups).mockResolvedValue([localGroup]);
    vi.mocked(serverApi.groupMembers).mockResolvedValue([alice]);
    vi.mocked(serverApi.users).mockResolvedValue([bob]);
    vi.mocked(serverApi.setGroupMembers).mockResolvedValue(undefined);
    render(<GroupsPage />);

    fireEvent.click(await screen.findByTestId('group-members-1'));
    expect(await screen.findByTestId('group-member-chip-10')).toHaveTextContent('Alice Adams');
    fireEvent.change(screen.getByTestId('group-member-search'), { target: { value: 'bob' } });
    fireEvent.click(await screen.findByTestId('group-member-add-11'));
    expect(serverApi.users).toHaveBeenCalledWith({ search: 'bob' });
    expect(screen.getByTestId('group-member-chip-11')).toHaveTextContent('Bob Brown');
    fireEvent.click(screen.getByTestId('group-members-save'));

    await waitFor(() => expect(serverApi.setGroupMembers).toHaveBeenCalledWith(1, [10, 11]));
    await waitFor(() => expect(screen.getByTestId('group-count-1')).toHaveTextContent('2'));
    expect(toast.show).toHaveBeenCalledWith('Members of "Analysts" saved', 'success');
  });
});
