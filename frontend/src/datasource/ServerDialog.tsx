// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { FormEvent } from 'react';
import { testConnection } from './api';
import type {
  ConnectionForm,
  ConnectorKind as KindInfo,
  IdentityMode,
} from './types';

type AuthMode = 'credentials' | 'viewer' | 'prompt' | 'none';
type TextField =
  | 'host'
  | 'database'
  | 'schema'
  | 'user'
  | 'password'
  | 'initialSql';

interface TestResultState {
  ok: boolean;
  message: string;
}

interface AuthOption {
  mode: AuthMode;
  label: string;
}

export interface ServerDialogProps {
  kind: KindInfo;
  onConnect(form: ConnectionForm): void;
  onClose(): void;
  initial?: ConnectionForm;
  test?: typeof testConnection;
}

function initialForm(kind: KindInfo, initial?: ConnectionForm): ConnectionForm {
  if (initial) {
    return { ...initial, kind: initial.kind || kind.kind, password: '' };
  }
  return {
    kind: kind.kind,
    host: '',
    port: kind.defaultPort,
    database: '',
    schema: '',
    user: '',
    password: '',
    secretRef: '',
    identity: 'none',
    initialSql: '',
    options: {},
  };
}

function viewerIdentity(kind: KindInfo): IdentityMode | undefined {
  return kind.identity.find((mode) => mode !== 'none');
}

function startingAuthMode(kind: KindInfo, initial?: ConnectionForm): AuthMode {
  if (initial?.credentials === 'prompt') {
    return 'prompt';
  }
  if (
    initial &&
    initial.identity !== 'none' &&
    viewerIdentity(kind) !== undefined
  ) {
    return 'viewer';
  }
  return kind.needsCredentials ? 'credentials' : 'none';
}

function caughtErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Connection failed';
}

function redactPassword(message: string, password: string): string {
  if (!password) {
    return message;
  }
  return message.split(password).join('[password removed]');
}

export function ServerDialog({
  kind,
  onConnect,
  onClose,
  initial,
  test = testConnection,
}: ServerDialogProps) {
  const [form, setForm] = useState<ConnectionForm>(() =>
    initialForm(kind, initial),
  );
  const [authMode, setAuthMode] = useState<AuthMode>(() =>
    startingAuthMode(kind, initial),
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResultState | null>(null);

  const viewerMode = viewerIdentity(kind);
  const showInitialSql = authMode === 'viewer' && viewerMode === 'initial_sql';
  const hostReady =
    !kind.fields.includes('host') || form.host.trim().length > 0;
  const databaseReady =
    !kind.fields.includes('database') || form.database.trim().length > 0;
  const canConnect = hostReady && databaseReady;

  const authOptions: AuthOption[] = [];
  if (kind.needsCredentials) {
    authOptions.push(
      { mode: 'credentials', label: 'Username and password' },
      {
        mode: 'prompt',
        label: 'Ask users for their own username and password',
      },
    );
  }
  if (viewerMode !== undefined) {
    authOptions.push({ mode: 'viewer', label: 'Viewer identity' });
  }
  if (!kind.needsCredentials) {
    authOptions.push({ mode: 'none', label: 'None' });
  }

  function updateText(field: TextField, value: string): void {
    setForm((current) => ({ ...current, [field]: value }));
    setTestResult(null);
  }

  function updatePort(value: string): void {
    const parsed = value === '' ? 0 : Number(value);
    setForm((current) => ({
      ...current,
      port: Number.isFinite(parsed) ? parsed : 0,
    }));
    setTestResult(null);
  }

  function selectAuthMode(mode: AuthMode): void {
    setAuthMode(mode);
    setForm((current) => {
      if (mode === 'prompt') {
        return { ...current, credentials: 'prompt' };
      }
      if (current.credentials !== undefined) {
        return { ...current, credentials: 'embedded' };
      }
      return current;
    });
    setTestResult(null);
  }

  function connectionPayload(): ConnectionForm {
    const identity: IdentityMode =
      authMode === 'viewer' && viewerMode !== undefined ? viewerMode : 'none';
    const payload: ConnectionForm = {
      ...form,
      kind: kind.kind,
      identity,
      user: authMode === 'credentials' ? form.user : '',
      password: authMode === 'credentials' ? form.password : '',
      initialSql: showInitialSql ? form.initialSql : '',
    };
    if (authMode === 'prompt') {
      payload.credentials = 'prompt';
    } else if (form.credentials !== undefined) {
      payload.credentials = 'embedded';
    }
    return payload;
  }

  async function handleTest(): Promise<void> {
    if (testing) {
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await test(connectionPayload());
      if (result.ok) {
        setTestResult({ ok: true, message: 'OK' });
      } else {
        setTestResult({
          ok: false,
          message: redactPassword(
            result.error || 'Connection failed',
            form.password,
          ),
        });
      }
    } catch (error: unknown) {
      setTestResult({
        ok: false,
        message: redactPassword(caughtErrorMessage(error), form.password),
      });
    } finally {
      setTesting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (canConnect) {
      onConnect(connectionPayload());
    }
  }

  return (
    <div className="ds-dialog-backdrop">
      <section
        className="ds-dialog ds-server-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-server-dialog-title"
        data-testid="ds-server-dialog"
      >
        <header className="ds-dialog-header">
          <h2 id="ds-server-dialog-title">Connect to {kind.label}</h2>
        </header>

        <form
          className="ds-server-form"
          data-testid="ds-server-form"
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="ds-server-fields">
            {kind.fields.includes('host') && (
              <div className="ds-field">
                <label htmlFor="ds-server-host">Server</label>
                <input
                  id="ds-server-host"
                  data-testid="ds-field-host"
                  type="text"
                  value={form.host}
                  required
                  autoComplete="off"
                  onChange={(event) => updateText('host', event.target.value)}
                />
              </div>
            )}
            {kind.fields.includes('port') && (
              <div className="ds-field">
                <label htmlFor="ds-server-port">Port</label>
                <input
                  id="ds-server-port"
                  data-testid="ds-field-port"
                  type="number"
                  min={0}
                  max={65535}
                  step={1}
                  value={form.port}
                  onChange={(event) => updatePort(event.target.value)}
                />
              </div>
            )}
            {kind.fields.includes('database') && (
              <div className="ds-field">
                <label htmlFor="ds-server-database">{kind.databaseLabel}</label>
                <input
                  id="ds-server-database"
                  data-testid="ds-field-database"
                  type="text"
                  value={form.database}
                  required
                  autoComplete="off"
                  onChange={(event) => updateText('database', event.target.value)}
                />
              </div>
            )}
            {kind.fields.includes('schema') && (
              <div className="ds-field">
                <label htmlFor="ds-server-schema">Schema</label>
                <input
                  id="ds-server-schema"
                  data-testid="ds-field-schema"
                  type="text"
                  value={form.schema}
                  autoComplete="off"
                  onChange={(event) => updateText('schema', event.target.value)}
                />
              </div>
            )}
          </div>

          <fieldset className="ds-authentication">
            <legend>Authentication</legend>
            {authOptions.map((option) => (
              <div className="ds-auth-option" key={option.mode}>
                <input
                  id={`ds-auth-${option.mode}`}
                  data-testid={`ds-auth-${option.mode}`}
                  type="radio"
                  name="authentication"
                  checked={authMode === option.mode}
                  onChange={() => selectAuthMode(option.mode)}
                />
                <label htmlFor={`ds-auth-${option.mode}`}>{option.label}</label>
              </div>
            ))}
          </fieldset>

          {kind.needsCredentials && authMode === 'credentials' && (
            <div className="ds-credentials">
              <div className="ds-field">
                <label htmlFor="ds-server-user">Username</label>
                <input
                  id="ds-server-user"
                  type="text"
                  value={form.user}
                  autoComplete="username"
                  onChange={(event) => updateText('user', event.target.value)}
                />
              </div>
              <div className="ds-field">
                <label htmlFor="ds-server-password">Password</label>
                <input
                  id="ds-server-password"
                  data-testid="ds-password"
                  type="password"
                  value={form.password}
                  autoComplete="current-password"
                  aria-describedby={initial ? 'ds-password-hint' : undefined}
                  onChange={(event) => updateText('password', event.target.value)}
                />
              </div>
              {initial && (
                <p
                  id="ds-password-hint"
                  className="ds-auth-hint"
                  data-testid="ds-password-hint"
                >
                  Leave empty to keep the saved credentials
                </p>
              )}
            </div>
          )}

          {authMode === 'viewer' && viewerMode === 'impersonate' && (
            <p className="ds-auth-hint">
              The signed-in viewer identity will be impersonated.
            </p>
          )}
          {showInitialSql && (
            <div className="ds-field ds-initial-sql-field">
              <label htmlFor="ds-initial-sql">Initial SQL</label>
              <textarea
                id="ds-initial-sql"
                data-testid="ds-initial-sql"
                rows={5}
                value={form.initialSql}
                aria-describedby="ds-initial-sql-hint"
                onChange={(event) => updateText('initialSql', event.target.value)}
              />
              <p
                id="ds-initial-sql-hint"
                className="ds-auth-hint"
                data-testid="ds-initial-sql-hint"
              >
                Viewer tokens: [TableauServerUser] and [TableauServerUserFull].
              </p>
            </div>
          )}

          {testResult && (
            <p
              className={`ds-test-result ${
                testResult.ok ? 'ds-test-result--ok' : 'ds-test-result--error'
              }`}
              data-testid="ds-test-result"
              role={testResult.ok ? 'status' : 'alert'}
            >
              {testResult.message}
            </p>
          )}

          <footer className="ds-dialog-actions">
            <button
              type="button"
              className="ds-button ds-test-connection"
              data-testid="ds-test-connection"
              disabled={testing}
              aria-busy={testing}
              onClick={() => void handleTest()}
            >
              Test connection
            </button>
            <button type="button" className="ds-button ds-cancel" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="ds-button ds-button-primary ds-sign-in"
              data-testid="ds-sign-in"
              disabled={!canConnect}
            >
              Sign In
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default ServerDialog;
