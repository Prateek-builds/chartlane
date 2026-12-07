// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { serverApi, setUnauthorizedHandler } from './serverApi';
import { ApiError } from './core';
import { setUserTimeZone } from './format';
import type { Me } from './types';

const SIGN_IN_ROUTE = '#/signin';
const EXPLORE_ROUTE = '#/explore';
const NEXT_ROUTE_KEY = 'srv.next';

export interface SessionContextValue {
  me: Me | null;
  loading: boolean;
  /** True while the first session lookup keeps failing because the server is down or restarting (not because nobody is signed in). */
  unreachable: boolean;
  signIn(username: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  switchSite(site: string): Promise<void>;
  refresh(): Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

// Waits between session lookups while the server cannot be reached; the last delay repeats.
export const SERVER_RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 10000];

/** A failed lookup that says nothing about the session: no connection (fetch throws a TypeError) or a 5xx from the server or proxy. */
function serverIsDown(error: unknown): boolean {
  return error instanceof ApiError ? error.status >= 500 : error instanceof TypeError;
}

function rememberCurrentRoute(): void {
  const hash = window.location.hash;
  if (hash === SIGN_IN_ROUTE) {
    return;
  }

  try {
    window.sessionStorage.setItem(NEXT_ROUTE_KEY, hash);
  } catch {
    // Storage may be disabled or unavailable; authentication must still work.
  }
}

function redirectToSignIn(): void {
  // `#/signin?sso_error=...` is where a failed single sign-on lands: keep its query so the page can show the message.
  if (window.location.hash === SIGN_IN_ROUTE || window.location.hash.startsWith(SIGN_IN_ROUTE + '?')) {
    return;
  }

  // An embedded view stays on its own route: EmbedRoute shows the sign-in form itself and can authenticate with a host app's JWT.
  if (window.location.hash.startsWith('#/embed/')) {
    return;
  }

  rememberCurrentRoute();
  window.location.hash = SIGN_IN_ROUTE;
}

/** The route a signed-out user asked for (read without clearing it): used to build single sign-on links that come back to it. */
export function peekRememberedRoute(): string | null {
  try {
    const next = window.sessionStorage.getItem(NEXT_ROUTE_KEY);
    return next && next !== SIGN_IN_ROUTE && !next.startsWith(SIGN_IN_ROUTE + '?') ? next : null;
  } catch {
    return null;
  }
}

function isSignInHash(hash: string): boolean {
  return hash === '' || hash === '#' || hash === SIGN_IN_ROUTE || hash.startsWith(SIGN_IN_ROUTE + '?');
}

function consumeRememberedRoute(): string | null {
  let next: string | null = null;

  try {
    next = window.sessionStorage.getItem(NEXT_ROUTE_KEY);
  } catch {
    return null;
  }

  try {
    window.sessionStorage.removeItem(NEXT_ROUTE_KEY);
  } catch {
    // A route read successfully can still be used if removal is not permitted.
  }

  return next;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);
  const mountedRef = useRef(false);
  const meRef = useRef<Me | null>(null);
  meRef.current = me;
  const requestVersionRef = useRef(0);

  const handleUnauthorized = useCallback(() => {
    if (!mountedRef.current) {
      return;
    }

    // Invalidate an in-flight me() request so it cannot restore a stale session.
    requestVersionRef.current += 1;
    setMe(null);
    setLoading(false);
    redirectToSignIn();
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;

    if (mountedRef.current) {
      setLoading(true);
    }

    try {
      // A restarting or locked server must not look like "signed out": keep asking until it answers.
      for (let attempt = 0; ; attempt += 1) {
        try {
          const nextMe = await serverApi.me();
          if (mountedRef.current && version === requestVersionRef.current) {
            setMe(nextMe);
          }
          return;
        } catch (error) {
          if (!mountedRef.current || version !== requestVersionRef.current) {
            return;
          }
          if (!serverIsDown(error)) {
            setMe(null);
            return;
          }
          setUnreachable(true);
          const delay = SERVER_RETRY_DELAYS_MS[Math.min(attempt, SERVER_RETRY_DELAYS_MS.length - 1)];
          await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
          if (!mountedRef.current || version !== requestVersionRef.current) {
            return;
          }
        }
      }
    } finally {
      if (mountedRef.current && version === requestVersionRef.current) {
        setUnreachable(false);
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setUnauthorizedHandler(handleUnauthorized);
    void refresh();

    return () => {
      mountedRef.current = false;
      requestVersionRef.current += 1;
      setUnauthorizedHandler(null);
    };
  }, [handleUnauthorized, refresh]);

  useEffect(() => {
    if (!loading && me === null) {
      redirectToSignIn();
    }
  }, [loading, me]);

  // A deep link pasted into a tab that already shows the sign-in page changes only the hash: remember it too.
  useEffect(() => {
    if (loading || me !== null) {
      return undefined;
    }
    const onHashChange = (): void => {
      // signIn() sets meRef before it moves the hash: do not bounce a fresh session back to the sign-in page
      if (meRef.current === null) {
        redirectToSignIn();
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [loading, me]);

  const signIn = useCallback(async (username: string, password: string): Promise<void> => {
    // A late response from the initial session lookup must not replace this login.
    requestVersionRef.current += 1;

    let startPage = EXPLORE_ROUTE;
    try {
      const nextMe = await serverApi.signin(username, password);
      meRef.current = nextMe;
      startPage = `#/${nextMe.user.preferences?.startPage ?? 'explore'}`;
      if (mountedRef.current) {
        setMe(nextMe);
        setLoading(false);
      }
    } catch (error) {
      if (mountedRef.current) {
        setLoading(false);
      }
      throw error;
    }

    // The editor sends people here with #/signin?return=<path>: go back to it (same-site paths only).
    const back = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('return');
    if (back && back.startsWith('/') && !back.startsWith('//')) {
      window.location.assign(back);
      return;
    }

    const remembered = consumeRememberedRoute();
    // Back to the page that was asked for: the remembered route, else the route in the address bar when it is not the sign-in page.
    const current = window.location.hash;
    window.location.hash =
      remembered && !isSignInHash(remembered)
        ? remembered
        : !isSignInHash(current)
          ? current
          : startPage;
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    await serverApi.signout();
    requestVersionRef.current += 1;

    if (mountedRef.current) {
      setMe(null);
      setLoading(false);
    }
    window.location.hash = SIGN_IN_ROUTE;
  }, []);

  const switchSite = useCallback(async (site: string): Promise<void> => {
    const nextMe = await serverApi.switchSite(site);
    requestVersionRef.current += 1;

    if (mountedRef.current) {
      setMe(nextMe);
      setLoading(false);
    }

    window.location.hash = EXPLORE_ROUTE;
    window.location.reload();
  }, []);

  setUserTimeZone(me?.user.preferences?.timeZone);

  const value = useMemo<SessionContextValue>(
    () => ({
      me,
      loading,
      unreachable,
      signIn,
      signOut,
      switchSite,
      refresh,
    }),
    [me, loading, unreachable, signIn, signOut, switchSite, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const session = useContext(SessionContext);
  if (session === null) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return session;
}
