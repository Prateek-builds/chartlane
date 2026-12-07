// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ServerApp } from './ServerApp';
import { useRoute } from './router';
import type { Route } from './router';
import { useSession } from './session';
import type { Me } from './types';

type Children = { children: ReactNode };
type SignInProps = { onSignIn: (username: string, password: string) => void };

vi.mock('./serverApi', () => ({ serverApi: { me: vi.fn() } }));
vi.mock('./router', () => ({ useRoute: vi.fn() }));
vi.mock('./session', () => ({
  SessionProvider: ({ children }: Children) => <>{children}</>,
  useSession: vi.fn(),
}));
vi.mock('./components/Toast', () => ({
  ToastProvider: ({ children }: Children) => <>{children}</>,
}));
vi.mock('./components/Shell', () => ({
  Shell: ({ children }: Children) => <div data-testid="shell">{children}</div>,
}));
vi.mock('./components/SignIn', () => ({
  SignIn: ({ onSignIn }: SignInProps) => (
    <form
      data-testid="signin-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSignIn('alice', 'secret');
      }}
    >
      <button type="submit" data-testid="signin-submit">Sign in</button>
    </form>
  ),
}));
vi.mock('./components/Explore', () => ({
  Explore: ({ projectId }: { projectId: number | null }) => (
    <div data-testid="explore" data-project-id={projectId ?? 'all'} />
  ),
}));
vi.mock('./components/WorkbookPage', () => ({
  WorkbookPage: ({ workbookId, viewName }: { workbookId: number; viewName?: string }) => (
    <div data-testid="workbook-title" data-workbook-id={workbookId} data-view={viewName} />
  ),
}));
vi.mock('./components/WorkbookOverview', () => ({
  WorkbookOverview: ({ workbookId }: { workbookId: number }) => (
    <div data-testid="workbook-overview" data-workbook-id={workbookId} />
  ),
}));
vi.mock('./components/ViewPage', () => ({
  ViewPage: ({ workbookId, viewName }: { workbookId: number; viewName: string }) => (
    <div data-testid="view-page" data-workbook-id={workbookId} data-view={viewName} />
  ),
}));
vi.mock('./components/DatasourcePage', () => ({ DatasourcePage: () => <div /> }));
vi.mock('./components/Favorites', () => ({ Favorites: () => <div /> }));
vi.mock('./components/Recents', () => ({ Recents: () => <div /> }));
vi.mock('./components/SearchResults', () => ({ SearchResults: () => <div /> }));
vi.mock('./admin/AdminLayout', () => ({
  AdminLayout: ({ children }: Children) => <>{children}</>,
}));
vi.mock('./admin/UsersPage', () => ({ UsersPage: () => <div /> }));
vi.mock('./admin/GroupsPage', () => ({ GroupsPage: () => <div /> }));
vi.mock('./admin/SitesPage', () => ({ SitesPage: () => <div /> }));
vi.mock('./admin/UsageLogPage', () => ({ UsageLogPage: () => <div /> }));

const signedIn = {
  user: { id: 1, username: 'alice', displayName: 'Alice', email: null, serverAdmin: false },
  site: { id: 1, name: 'Default', contentUrl: 'default' },
  siteRole: 'Viewer',
  groups: [],
  sites: [{ id: 1, name: 'Default', contentUrl: 'default' }],
  canPublish: false,
  isAdmin: false,
} as Me;

function mockSession(me: Me | null, loading = false) {
  const signIn = vi.fn();
  vi.mocked(useSession).mockReturnValue({
    me,
    loading,
    unreachable: false,
    signIn,
    signOut: vi.fn(),
    switchSite: vi.fn(),
    refresh: vi.fn(),
  } as ReturnType<typeof useSession>);
  return signIn;
}

function mockRoute(name: string, params: Record<string, string> = {}) {
  vi.mocked(useRoute).mockReturnValue({
    name,
    params,
    query: new URLSearchParams(),
  } as Route);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRoute('explore');
});

describe('ServerApp', () => {
  it('shows a loading status while the session is resolving', () => {
    mockSession(null, true);
    render(<ServerApp />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
  });

  it('gates signed-out users and forwards credentials on sign-in', () => {
    const signIn = mockSession(null);
    render(<ServerApp />);
    expect(screen.getByTestId('signin-form')).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByTestId('signin-form'));
    expect(signIn).toHaveBeenCalledWith('alice', 'secret');
  });

  it('renders Explore inside the shell with the parsed project id', () => {
    mockSession(signedIn);
    mockRoute('explore', { projectId: '12' });
    render(<ServerApp />);
    expect(screen.getByTestId('shell')).toBeInTheDocument();
    expect(screen.getByTestId('explore')).toHaveAttribute('data-project-id', '12');
    expect(document.body).toHaveClass('srv-body');
  });

  it('passes the workbook id and selected view to ViewPage', () => {
    mockSession(signedIn);
    mockRoute('workbook', { id: '7', view: 'Sheet 1' });
    render(<ServerApp />);
    const page = screen.getByTestId('view-page');
    expect(page).toHaveAttribute('data-workbook-id', '7');
    expect(page).toHaveAttribute('data-view', 'Sheet 1');
  });

  it("renders workbook-overview for '/workbooks/1' and view-page for '/workbooks/1/views/Overview'", () => {
    mockSession(signedIn);
    mockRoute('workbook', { id: '1' });
    const { rerender } = render(<ServerApp />);
    expect(screen.getByTestId('workbook-overview')).toBeInTheDocument();
    expect(screen.queryByTestId('view-page')).not.toBeInTheDocument();

    mockRoute('workbook', { id: '1', view: 'Overview' });
    rerender(<ServerApp />);
    expect(screen.getByTestId('view-page')).toBeInTheDocument();
    expect(screen.queryByTestId('workbook-overview')).not.toBeInTheDocument();
  });

  it('falls back to Explore for an invalid workbook id', () => {
    mockSession(signedIn);
    mockRoute('workbook', { id: 'not-a-number' });
    render(<ServerApp />);
    expect(screen.getByTestId('explore')).toHaveAttribute('data-project-id', 'all');
    expect(screen.queryByTestId('workbook-title')).not.toBeInTheDocument();
  });
});
