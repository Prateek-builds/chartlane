// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Logo } from '../../components/Logo';
import { ApiError } from '../serverApi';
import type { SsoProvider } from '../sso';
import '../styles/signin.css';

export interface SignInProps {
  onSignIn: (username: string, password: string) => Promise<void>;
  ssoProviders?: SsoProvider[];
  ssoError?: string | null;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) {
      return 'Invalid username or password';
    }
    return error.message || 'Sign in failed';
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Sign in failed';
}

function ssoErrorMessage(code: string): string {
  switch (code) {
    case 'disabled':
      return 'Single sign-on is not enabled';
    case 'bad_response':
      return 'The identity provider response could not be verified';
    case 'bad_state':
      return 'The sign-in attempt expired, please try again';
    case 'replay':
      return 'This sign-in response was already used';
    case 'no_username':
      return 'The identity provider did not send a username';
    case 'idp_unreachable':
      return 'The identity provider could not be reached';
    case 'not_licensed':
      return 'You are not licensed for this site';
    case 'inactive':
      return 'This account is deactivated';
    default:
      return 'Single sign-on failed';
  }
}

export function SignIn({
  onSignIn,
  ssoProviders = [],
  ssoError = null,
}: SignInProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await onSignIn(username, password);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="srv-signin-page">
      <section className="srv-signin-card" aria-labelledby="srv-signin-title">
        <div className="srv-signin-brand">
          <Logo />
          <h1 className="srv-signin-title" id="srv-signin-title">
            ChartLane Server
          </h1>
          <p className="srv-signin-subtitle">Sign in to your server</p>
        </div>

        <form
          className="srv-signin-form"
          data-testid="signin-form"
          onSubmit={handleSubmit}
          aria-busy={busy}
        >
          <div className="srv-signin-field">
            <label className="srv-signin-label" htmlFor="srv-signin-username">
              Username
            </label>
            <input
              ref={usernameRef}
              className="srv-signin-input"
              data-testid="signin-username"
              id="srv-signin-username"
              name="username"
              type="text"
              autoComplete="username"
              autoFocus
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>

          <div className="srv-signin-field">
            <label className="srv-signin-label" htmlFor="srv-signin-password">
              Password
            </label>
            <input
              className="srv-signin-input"
              data-testid="signin-password"
              id="srv-signin-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          <button
            className="srv-signin-submit"
            data-testid="signin-submit"
            type="submit"
            disabled={busy}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          {error !== null && (
            <p className="srv-signin-error" data-testid="signin-error" role="alert">
              {error}
            </p>
          )}

          {ssoError !== null && (
            <p
              className="srv-signin-error"
              data-testid="signin-sso-error"
              role="alert"
            >
              {ssoErrorMessage(ssoError)}
            </p>
          )}
        </form>

        {ssoProviders.length > 0 && (
          <div className="srv-signin-sso">
            <div className="srv-signin-sso-separator">or</div>
            {ssoProviders.map((provider) => (
              <a
                key={provider.protocol}
                className="srv-signin-sso-button"
                data-testid={`signin-sso-${provider.protocol}`}
                href={provider.loginUrl}
              >
                Sign in with {provider.label}
              </a>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
