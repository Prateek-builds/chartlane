// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import type { FormEvent } from 'react';

export interface CredentialsPromptProps {
  datasourceName: string;
  onSubmit(user: string, password: string): void | Promise<void>;
  onCancel(): void;
}

const REQUIRED_FIELDS_MESSAGE = 'Enter a username and password.';
const SUBMIT_ERROR_MESSAGE =
  'We could not save these credentials. Check the username and password and try again.';

export function CredentialsPrompt({
  datasourceName,
  onSubmit,
  onCancel,
}: CredentialsPromptProps) {
  const titleId = useId();
  const userId = useId();
  const passwordId = useId();
  const noteId = useId();
  const errorId = useId();

  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) {
      return;
    }

    const normalizedUser = user.trim();
    if (!normalizedUser || password.length === 0) {
      setError(REQUIRED_FIELDS_MESSAGE);
      return;
    }

    setPending(true);
    setError(null);
    try {
      await onSubmit(normalizedUser, password);
      // Do not retain the password if the caller leaves the dialog mounted.
      setPassword('');
    } catch {
      // Server errors can contain arbitrary text; never risk echoing a password.
      setError(SUBMIT_ERROR_MESSAGE);
    } finally {
      setPending(false);
    }
  }

  const describedBy = error ? `${noteId} ${errorId}` : noteId;

  return (
    <div className="ds-credentials-prompt-overlay">
      <div
        className="ds-credentials-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
      >
        <form
          className="ds-credentials-prompt-form"
          onSubmit={handleSubmit}
          aria-busy={pending}
          noValidate
        >
          <h2 className="ds-credentials-prompt-title" id={titleId}>
            Sign in to {datasourceName}
          </h2>

          <div className="ds-credentials-prompt-field">
            <label className="ds-credentials-prompt-label" htmlFor={userId}>
              User
            </label>
            <input
              className="ds-credentials-prompt-input"
              id={userId}
              name="username"
              type="text"
              value={user}
              onChange={(event) => {
                setUser(event.target.value);
                setError(null);
              }}
              autoComplete="username"
              autoFocus
              required
              disabled={pending}
              spellCheck={false}
            />
          </div>

          <div className="ds-credentials-prompt-field">
            <label
              className="ds-credentials-prompt-label"
              htmlFor={passwordId}
            >
              Password
            </label>
            <input
              className="ds-credentials-prompt-input"
              id={passwordId}
              name="password"
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
              autoComplete="current-password"
              required
              disabled={pending}
            />
          </div>

          <div className="ds-credentials-prompt-note" id={noteId}>
            <strong>Remember for this data source</strong>
            <p>
              Your credentials are always stored for your viewer account and
              reused for this data source. They are not shared with other
              viewers.
            </p>
          </div>

          {error && (
            <p
              className="ds-credentials-prompt-error"
              id={errorId}
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="ds-credentials-prompt-actions">
            <button
              className="ds-credentials-prompt-button"
              type="button"
              onClick={onCancel}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              className="ds-credentials-prompt-button ds-credentials-prompt-button-primary"
              type="submit"
              disabled={pending}
            >
              {pending ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default CredentialsPrompt;
