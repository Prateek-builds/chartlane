// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '../session';
import type { Me } from '../types';
import { Shell } from './Shell';

vi.mock('../session', () => ({ useSession: vi.fn() }));

const signIn = vi.fn(
  async (_username: string, _password: string): Promise<void> => {},
);
const signOut = vi.fn(async (): Promise<void> => {});
const switchSite = vi.fn(async (_site: string): Promise<void> => {});
const refresh = vi.fn(async (): Promise<void> => {});
const useSessionMock = vi.mocked(useSession);

const me: Me = {
  user: {
    id: 1,
    username: 'ada',
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    serverAdmin: false,
  },
  site: { id: 1, name: 'Default', contentUrl: 'default' },
  siteRole: 'SiteAdministrator',
  groups: ['Everyone'],
  sites: [{ id: 1, name: 'Default', contentUrl: 'default' }],
  canPublish: true,
  isAdmin: false,
};

function renderShell(nextMe: Me = me): void {
  useSessionMock.mockReturnValue({
    me: nextMe,
    loading: false,
    unreachable: false,
    signIn,
    signOut,
    switchSite,
    refresh,
  });
  render(
    <Shell>
      <p>Page body</p>
    </Shell>,
  );
}

describe('Shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '#/explore';
  });

  it('renders navigation and body, marking only the active section', () => {
    renderShell();

    expect(screen.getByTestId('shell')).toBeInTheDocument();
    expect(screen.getByText('Page body')).toBeVisible();
    expect(screen.getByTestId('nav-explore')).toHaveAttribute(
      'href',
      '#/explore',
    );
    expect(screen.getByTestId('nav-explore')).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByTestId('nav-favorites')).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByTestId('nav-recents')).toHaveAttribute(
      'href',
      '#/recents',
    );
    expect(screen.queryByTestId('nav-admin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('site-switcher')).not.toBeInTheDocument();
  });

  it('shows the admin link to admins and marks admin routes active', () => {
    window.location.hash = '#/admin/users';
    renderShell({ ...me, isAdmin: true });

    const adminLink = screen.getByTestId('nav-admin');
    expect(adminLink).toHaveAttribute('href', '#/admin/users');
    expect(adminLink).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('nav-explore')).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('switches sites using the selected content URL', () => {
    renderShell({
      ...me,
      sites: [...me.sites, { id: 2, name: 'West', contentUrl: 'west' }],
    });

    const switcher = screen.getByTestId('site-switcher');
    expect(switcher).toHaveValue('default');
    fireEvent.change(switcher, { target: { value: 'west' } });
    expect(switchSite).toHaveBeenCalledWith('west');
  });

  it('navigates to an encoded search route on Enter', () => {
    renderShell();

    const input = screen.getByTestId('search-input');
    fireEvent.change(input, { target: { value: 'sales & margin' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    expect(window.location.hash).toBe(
      '#/search?q=sales%20%26%20margin',
    );
  });

  it('shows account details and signs out from the user menu', () => {
    renderShell();

    const userMenu = screen.getByTestId('user-menu');
    expect(userMenu).toHaveTextContent('Ada Lovelace');
    expect(userMenu).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(userMenu);
    expect(userMenu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('SiteAdministrator')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('signout'));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('signout')).not.toBeInTheDocument();
  });
});
