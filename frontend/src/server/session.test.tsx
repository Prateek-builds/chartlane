// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider, useSession } from './session';
import { ApiError } from './core';
import type { Me } from './types';

const mocks = vi.hoisted(() => {
  const unauthorized: { handler: (() => void) | null } = { handler: null };

  return {
    unauthorized,
    me: vi.fn(),
    signin: vi.fn(),
    signout: vi.fn(),
    switchSite: vi.fn(),
    setUnauthorizedHandler: vi.fn((handler: (() => void) | null) => {
      unauthorized.handler = handler;
    }),
  };
});

vi.mock('./serverApi', () => ({
  serverApi: {
    me: mocks.me,
    signin: mocks.signin,
    signout: mocks.signout,
    switchSite: mocks.switchSite,
  },
  setUnauthorizedHandler: mocks.setUnauthorizedHandler,
}));

const site = {
  id: 1,
  name: 'Default',
  contentUrl: 'default',
};

const currentUser: Me = {
  user: {
    id: 7,
    username: 'alice',
    displayName: 'Alice Example',
    email: 'alice@example.com',
    serverAdmin: false,
  },
  site,
  siteRole: 'Creator',
  groups: ['Everyone'],
  sites: [site],
  canPublish: true,
  isAdmin: false,
};

function SessionProbe() {
  const { me, loading, signIn, signOut } = useSession();

  return (
    <div>
      <output data-testid="session-state">
        {loading ? 'loading' : me?.user.username ?? 'anonymous'}
      </output>
      <button
        type="button"
        data-testid="probe-signin"
        onClick={() => {
          void signIn('alice', 'correct-password');
        }}
      >
        Sign in
      </button>
      <button
        type="button"
        data-testid="probe-signout"
        onClick={() => {
          void signOut();
        }}
      >
        Sign out
      </button>
    </div>
  );
}

function renderSession() {
  return render(
    <SessionProvider>
      <SessionProbe />
    </SessionProvider>,
  );
}

describe('SessionProvider', () => {
  beforeEach(() => {
    window.location.hash = '';
    window.sessionStorage.clear();

    mocks.me.mockReset();
    mocks.signin.mockReset();
    mocks.signout.mockReset();
    mocks.switchSite.mockReset();
    mocks.setUnauthorizedHandler.mockClear();
    mocks.unauthorized.handler = null;
  });

  afterEach(() => {
    cleanup();
  });

  it('loads the current user on mount and finishes loading', async () => {
    window.location.hash = '#/explore';
    mocks.me.mockResolvedValue(currentUser);

    renderSession();

    expect(mocks.me).toHaveBeenCalledTimes(1);
    expect(mocks.setUnauthorizedHandler).toHaveBeenCalledWith(expect.any(Function));

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('alice');
    });

    expect(screen.getByTestId('session-state')).not.toHaveTextContent('loading');
    expect(window.location.hash).toBe('#/explore');
  });

  it('redirects an anonymous visitor and remembers the requested route', async () => {
    window.location.hash = '#/favorites';
    mocks.me.mockRejectedValue(new Error('No active session'));

    renderSession();

    await waitFor(() => {
      expect(window.location.hash).toBe('#/signin');
    });

    expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous');
    expect(window.sessionStorage.getItem('srv.next')).toBe('#/favorites');
  });

  it('a 401 from the session lookup means signed out', async () => {
    window.location.hash = '#/favorites';
    mocks.me.mockRejectedValue(new ApiError(401, 'Not signed in'));

    renderSession();

    await waitFor(() => {
      expect(window.location.hash).toBe('#/signin');
    });
    expect(mocks.me).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a restarting server (502 from the proxy)', () => new ApiError(502, 'Bad Gateway')],
    ['a busy database (503)', () => new ApiError(503, 'The server database is busy')],
    ['no connection at all', () => new TypeError('Failed to fetch')],
  ])('keeps the visitor on the page while %s is down, then recovers without a sign-in', async (_name, makeError) => {
    vi.useFakeTimers();
    try {
      window.location.hash = '#/workbooks/9';
      mocks.me.mockRejectedValueOnce(makeError()).mockRejectedValueOnce(makeError()).mockResolvedValue(currentUser);

      renderSession();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId('session-state')).toHaveTextContent('loading');
      expect(window.location.hash).toBe('#/workbooks/9');
      expect(window.sessionStorage.getItem('srv.next')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(500 + 1000);
      });
      expect(mocks.me).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('session-state')).toHaveTextContent('alice');
      expect(window.location.hash).toBe('#/workbooks/9');
    } finally {
      vi.useRealTimers();
    }
  });

  it('signs in and restores the remembered route', async () => {
    window.location.hash = '#/signin';
    window.sessionStorage.setItem('srv.next', '#/workbooks/42');
    mocks.me.mockRejectedValue(new Error('No active session'));
    mocks.signin.mockResolvedValue(currentUser);

    renderSession();

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous');
    });

    fireEvent.click(screen.getByTestId('probe-signin'));

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('alice');
    });

    expect(mocks.signin).toHaveBeenCalledWith('alice', 'correct-password');
    expect(window.location.hash).toBe('#/workbooks/42');
    expect(window.sessionStorage.getItem('srv.next')).toBeNull();
  });

  it('remembers a deep link pasted while the sign-in page is open and returns to it', async () => {
    window.location.hash = '#/signin';
    mocks.me.mockRejectedValue(new Error('No active session'));
    mocks.signin.mockResolvedValue(currentUser);

    renderSession();
    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous');
    });

    // only the hash changes (no reload): the route is remembered and the page stays on sign-in
    await act(async () => {
      window.location.hash = '#/workbooks/11/v/Sales';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(window.location.hash).toBe('#/signin'));
    expect(window.sessionStorage.getItem('srv.next')).toBe('#/workbooks/11/v/Sales');

    fireEvent.click(screen.getByTestId('probe-signin'));
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('alice'));
    expect(window.location.hash).toBe('#/workbooks/11/v/Sales');
  });

  it('goes to the address-bar route after sign-in when nothing was remembered', async () => {
    window.location.hash = '#/signin';
    mocks.me.mockRejectedValue(new Error('No active session'));
    mocks.signin.mockImplementation(async () => {
      window.location.hash = '#/favorites';          // e.g. the route changed while the request was in flight
      return currentUser;
    });
    renderSession();
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous'));
    fireEvent.click(screen.getByTestId('probe-signin'));
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('alice'));
    expect(window.location.hash).toBe('#/favorites');
  });

  it('signs out and navigates to the sign-in route', async () => {
    window.location.hash = '#/explore';
    mocks.me.mockResolvedValue(currentUser);
    mocks.signout.mockResolvedValue(undefined);

    renderSession();

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('alice');
    });

    fireEvent.click(screen.getByTestId('probe-signout'));

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous');
    });

    expect(mocks.signout).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('#/signin');
  });

  it('handles a 401, remembers the route, and unregisters on unmount', async () => {
    window.location.hash = '#/explore';
    mocks.me.mockResolvedValue(currentUser);

    const view = renderSession();

    await waitFor(() => {
      expect(screen.getByTestId('session-state')).toHaveTextContent('alice');
    });

    window.location.hash = '#/workbooks/42/v/Summary';
    expect(mocks.unauthorized.handler).toEqual(expect.any(Function));

    act(() => {
      mocks.unauthorized.handler?.();
    });

    expect(screen.getByTestId('session-state')).toHaveTextContent('anonymous');
    expect(window.sessionStorage.getItem('srv.next')).toBe('#/workbooks/42/v/Summary');
    expect(window.location.hash).toBe('#/signin');

    view.unmount();

    expect(mocks.setUnauthorizedHandler).toHaveBeenLastCalledWith(null);
    expect(mocks.unauthorized.handler).toBeNull();
  });
});
