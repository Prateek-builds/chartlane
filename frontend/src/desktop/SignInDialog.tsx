// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import type {
  CSSProperties,
  FormEvent,
  ReactElement,
} from 'react';

export type SignInInfo = Record<string, unknown>;

export interface SignInDialogProps {
  open: boolean;
  onClose: () => void;
  onSignedIn: (info: SignInInfo) => void;
}

const WRONG_CREDENTIALS = 'Wrong user name or password';

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  background: 'rgba(15, 23, 42, 0.45)',
};

const dialogStyle: CSSProperties = {
  width: 'min(420px, 100%)',
  maxHeight: '90vh',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: 22,
  border: '1px solid var(--border, #d7dce2)',
  borderRadius: 8,
  background: 'var(--panel, #ffffff)',
  color: 'var(--text, #1f2937)',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.25)',
};

const formStyle: CSSProperties = {
  display: 'grid',
  gap: 13,
};

const labelStyle: CSSProperties = {
  display: 'grid',
  gap: 5,
  fontSize: 13,
  fontWeight: 600,
};

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  border: '1px solid var(--border, #c8cfD8)',
  borderRadius: 4,
  background: 'var(--input-bg, #ffffff)',
  color: 'inherit',
  font: 'inherit',
  fontWeight: 400,
};

const primaryButtonStyle: CSSProperties = {
  padding: '8px 16px',
  border: '1px solid var(--accent, #2563eb)',
  borderRadius: 4,
  background: 'var(--accent, #2563eb)',
  color: 'var(--accent-contrast, #ffffff)',
  font: 'inherit',
  fontWeight: 600,
};

const secondaryButtonStyle: CSSProperties = {
  padding: '8px 16px',
  border: '1px solid var(--border, #c8cfd8)',
  borderRadius: 4,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
};

function isRecord(value: unknown): value is SignInInfo {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function responseError(
  response: Response,
  payload: unknown,
  fallback: string,
): string {
  if (isRecord(payload) && typeof payload.detail === 'string') {
    const detail = payload.detail.trim();
    if (detail) return detail;
  }
  return `${fallback} (${response.status})`;
}

export async function signOut(): Promise<void> {
  const response = await fetch('/api/desktop/server/signout', {
    method: 'POST',
  });
  const payload = await readJson(response);
  if (!response.ok) {
    throw new Error(responseError(response, payload, 'Sign out failed'));
  }
}

export function SignInDialog({
  open,
  onClose,
  onSignedIn,
}: SignInDialogProps): ReactElement | null {
  const id = useId();
  const urlRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [site, setSite] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setError(null);
      urlRef.current?.focus();
    } else {
      setPassword('');
    }
  }, [open]);

  if (!open) return null;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError(null);
    let signedIn: SignInInfo | null = null;

    try {
      const response = await fetch('/api/desktop/server/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          user: user.trim(),
          password,
          site: site.trim(),
          remember,
        }),
      });
      const payload = await readJson(response);

      if (!response.ok) {
        setError(
          response.status === 401
            ? WRONG_CREDENTIALS
            : responseError(response, payload, 'Sign in failed'),
        );
        return;
      }

      signedIn = isRecord(payload) ? payload : {};
      setPassword('');
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Unable to sign in',
      );
    } finally {
      setBusy(false);
    }

    if (signedIn) onSignedIn(signedIn);
  }

  const titleId = `${id}-title`;
  const siteHintId = `${id}-site-hint`;

  return (
    <div className="desktop-signin-overlay" style={overlayStyle}>
      <section
        className="desktop-signin-dialog"
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} style={{ margin: '0 0 18px', fontSize: 20 }}>
          Sign in to ChartLane Server
        </h2>
        <form onSubmit={submit} style={formStyle} aria-busy={busy}>
          <label htmlFor={`${id}-url`} style={labelStyle}>
            Server URL
            <input
              ref={urlRef}
              id={`${id}-url`}
              style={inputStyle}
              type="text"
              inputMode="url"
              autoComplete="url"
              placeholder="https://chartlane.example.com"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              required
            />
          </label>

          <label htmlFor={`${id}-user`} style={labelStyle}>
            Username
            <input
              id={`${id}-user`}
              style={inputStyle}
              type="text"
              autoComplete="username"
              value={user}
              onChange={(event) => setUser(event.target.value)}
              required
            />
          </label>

          <label htmlFor={`${id}-password`} style={labelStyle}>
            Password
            <input
              id={`${id}-password`}
              style={inputStyle}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>

          <label htmlFor={`${id}-site`} style={labelStyle}>
            Site
            <input
              id={`${id}-site`}
              style={inputStyle}
              type="text"
              autoComplete="off"
              value={site}
              aria-describedby={siteHintId}
              onChange={(event) => setSite(event.target.value)}
            />
          </label>
          <span
            id={siteHintId}
            style={{ marginTop: -10, fontSize: 12, color: 'var(--muted, #64748b)' }}
          >
            Optional; leave blank for the default site.
          </span>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember me
          </label>

          {error && (
            <p
              role="alert"
              style={{
                margin: 0,
                color: 'var(--danger, #b91c1c)',
                fontSize: 13,
              }}
            >
              {error}
            </p>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryButtonStyle} onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              style={{
                ...primaryButtonStyle,
                opacity: busy ? 0.7 : 1,
                cursor: busy ? 'wait' : 'pointer',
              }}
              disabled={busy}
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
