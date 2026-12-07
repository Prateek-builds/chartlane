// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { UserRow } from '../types';
import { AdminLayout } from './AdminLayout';
import { UsersPage } from './UsersPage';

const harness = vi.hoisted(() => ({
  show: vi.fn(),
  me: null as {
    isAdmin: boolean;
    user: { serverAdmin: boolean };
  } | null,
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    users: vi.fn(),
    createUser: vi.fn(),
    patchUser: vi.fn(),
    deleteUser: vi.fn(),
  },
}));

vi.mock('../router', () => ({
  routeHref: (name: string) => `#/${name.replace('admin-', 'admin/')}`,
}));

vi.mock('../session', () => ({
  useSession: () => ({ me: harness.me }),
}));

vi.mock('../components/Toast', () => ({
  useToast: () => ({ show: harness.show }),
}));

const ada: UserRow = {
  id: 1,
  username: 'ada',
  displayName: 'Ada Lovelace',
  email: 'ada@example.com',
  siteRole: 'Viewer',
  active: true,
  authSource: 'local',
  lastLogin: null,
};

describe('AdminLayout and UsersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.me = { isAdmin: true, user: { serverAdmin: false } };
    vi.mocked(serverApi.users).mockResolvedValue([]);
    vi.mocked(serverApi.patchUser).mockResolvedValue({} as never);
  });

  it('renders navigation and children for a server admin', () => {
    harness.me = { isAdmin: true, user: { serverAdmin: true } };
    render(
      <AdminLayout>
        <p>User administration</p>
      </AdminLayout>,
    );

    expect(screen.getByTestId('admin-layout')).toBeInTheDocument();
    expect(screen.getByTestId('admin-nav-users')).toHaveAttribute(
      'href',
      '#/admin/users',
    );
    expect(screen.getByTestId('admin-nav-sites')).toHaveAttribute(
      'href',
      '#/admin/sites',
    );
    expect(screen.getByText('User administration')).toBeInTheDocument();
    expect(screen.queryByTestId('no-access')).not.toBeInTheDocument();
  });

  it('shows the Migration link to site administrators with the migrate href', () => {
    render(
      <AdminLayout>
        <p>User administration</p>
      </AdminLayout>,
    );

    const migrationLink = screen.getByTestId('admin-migration');
    expect(migrationLink).toHaveTextContent('Migration');
    expect(migrationLink).toHaveAttribute('href', '/migrate');
    expect(migrationLink.tagName).toBe('A');
  });

  it('shows the access error instead of children to non-admins', () => {
    harness.me = { isAdmin: false, user: { serverAdmin: false } };
    render(
      <AdminLayout>
        <p>Restricted content</p>
      </AdminLayout>,
    );

    expect(screen.getByTestId('no-access')).toHaveTextContent(
      'You do not have access',
    );
    expect(screen.queryByText('Restricted content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-nav-sites')).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-migration')).not.toBeInTheDocument();
  });

  it('loads and displays user rows', async () => {
    vi.mocked(serverApi.users).mockResolvedValue([ada]);
    render(<UsersPage />);

    expect(await screen.findByTestId('user-row-1')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByTestId('user-role-1')).toHaveValue('Viewer');
    expect(screen.getByTestId('user-active-1')).toBeChecked();
    expect(screen.queryByTestId('user-save')).not.toBeInTheDocument();
    expect(serverApi.users).toHaveBeenCalledWith({ search: '' });
  });

  it('saves a changed site role through the API', async () => {
    vi.mocked(serverApi.users).mockResolvedValue([ada]);
    render(<UsersPage />);
    await screen.findByTestId('user-row-1');

    fireEvent.change(screen.getByTestId('user-role-1'), {
      target: { value: 'Creator' },
    });
    fireEvent.click(screen.getByTestId('user-save'));

    await waitFor(() => {
      expect(serverApi.patchUser).toHaveBeenCalledWith(1, {
        siteRole: 'Creator',
        active: true,
      });
    });
    await waitFor(() => {
      expect(harness.show).toHaveBeenCalledWith('User updated', 'success');
      expect(screen.queryByTestId('user-save')).not.toBeInTheDocument();
    });
  });

  it('shows the API error and empty state when loading users fails', async () => {
    vi.mocked(serverApi.users).mockRejectedValue(
      new Error('User service unavailable'),
    );
    render(<UsersPage />);

    expect(await screen.findByText('No users found')).toBeInTheDocument();
    expect(harness.show).toHaveBeenCalledWith(
      'User service unavailable',
      'error',
    );
    expect(screen.getByTestId('users-table')).toHaveAttribute(
      'aria-busy',
      'false',
    );
  });
});
