// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ServerDialog from './ServerDialog';
import type {
  ConnectionForm,
  ConnectorKind,
  TestConnectionResult,
} from './types';

const trino: ConnectorKind = {
  kind: 'trino',
  label: 'Trino',
  defaultPort: 8080,
  fields: ['host', 'port', 'database', 'schema'],
  databaseLabel: 'Catalog',
  identity: ['none', 'impersonate'],
  customSql: true,
  needsCredentials: true,
};

const exasol: ConnectorKind = {
  kind: 'exasol',
  label: 'Exasol',
  defaultPort: 8563,
  fields: ['host', 'port', 'database', 'schema'],
  databaseLabel: 'Database',
  identity: ['none', 'initial_sql'],
  customSql: true,
  needsCredentials: true,
};

const duckdb: ConnectorKind = {
  kind: 'duckdb',
  label: 'DuckDB',
  defaultPort: 0,
  fields: ['database'],
  databaseLabel: 'Path',
  identity: ['none'],
  customSql: true,
  needsCredentials: false,
};

function stubTest(result: TestConnectionResult) {
  return vi.fn(
    async (_connection: ConnectionForm): Promise<TestConnectionResult> => result,
  );
}

function changeLabel(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function signInButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;
}

function savedConnection(): ConnectionForm {
  return {
    kind: 'trino',
    host: 'saved.example.com',
    port: 8443,
    database: 'saved_catalog',
    schema: 'saved_schema',
    user: 'saved_user',
    password: 'password-that-must-not-be-rendered',
    credentials: 'embedded',
    secretRef: '',
    identity: 'none',
    initialSql: '',
    options: { ssl: true },
  };
}

afterEach(() => {
  cleanup();
});

describe('ServerDialog', () => {
  it('renders Trino metadata, its default port and a protected password', () => {
    render(
      <ServerDialog kind={trino} onConnect={vi.fn()} onClose={vi.fn()} />,
    );

    expect(
      screen.getByRole('heading', { name: 'Connect to Trino' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog')).toBeInTheDocument();
    expect(screen.getByLabelText('Port')).toHaveValue(8080);
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'type',
      'password',
    );
    expect(
      screen.getByRole('radio', { name: 'Username and password' }),
    ).toBeChecked();
  });

  it('disables Sign In until both server and catalog are filled', () => {
    render(
      <ServerDialog kind={trino} onConnect={vi.fn()} onClose={vi.fn()} />,
    );

    expect(signInButton()).toBeDisabled();

    changeLabel('Server', 'warehouse.example.com');
    expect(signInButton()).toBeDisabled();

    changeLabel('Catalog', 'sales');
    expect(signInButton()).toBeEnabled();

    changeLabel('Server', '   ');
    expect(signInButton()).toBeDisabled();
  });

  it('requires only the path for DuckDB', () => {
    render(
      <ServerDialog kind={duckdb} onConnect={vi.fn()} onClose={vi.fn()} />,
    );

    expect(screen.queryByLabelText('Server')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Port')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
    expect(signInButton()).toBeDisabled();

    changeLabel('Path', '/data/local.duckdb');
    expect(signInButton()).toBeEnabled();
  });

  it('shows OK after a successful connection test', async () => {
    const test = stubTest({ ok: true, serverInfo: 'Trino 435' });
    render(
      <ServerDialog
        kind={trino}
        onConnect={vi.fn()}
        onClose={vi.fn()}
        test={test}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByTestId('ds-test-result')).toHaveTextContent('OK');
    expect(test).toHaveBeenCalledTimes(1);
    expect(test).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'trino', port: 8080 }),
    );
  });

  it('shows the server error after a failed connection test', async () => {
    const test = stubTest({
      ok: false,
      error: 'The catalog does not exist',
    });
    render(
      <ServerDialog
        kind={trino}
        onConnect={vi.fn()}
        onClose={vi.fn()}
        test={test}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    const result = await screen.findByTestId('ds-test-result');
    expect(result).toHaveTextContent('The catalog does not exist');
    expect(result).toHaveClass('ds-test-result--error');
  });

  it('shows initial SQL and viewer tokens for Exasol viewer identity', () => {
    render(
      <ServerDialog kind={exasol} onConnect={vi.fn()} onClose={vi.fn()} />,
    );

    expect(screen.getByLabelText('Port')).toHaveValue(8563);
    expect(screen.queryByLabelText('Initial SQL')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Viewer identity' }));

    expect(screen.getByLabelText('Initial SQL')).toBeInTheDocument();
    const hint = screen.getByTestId('ds-initial-sql-hint');
    expect(hint).toHaveTextContent('[TableauServerUser]');
    expect(hint).toHaveTextContent('[TableauServerUserFull]');
  });

  it('does not show initial SQL for Trino impersonation', () => {
    render(
      <ServerDialog kind={trino} onConnect={vi.fn()} onClose={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Viewer identity' }));

    expect(screen.queryByLabelText('Initial SQL')).not.toBeInTheDocument();
    expect(
      screen.getByText('The signed-in viewer identity will be impersonated.'),
    ).toBeInTheDocument();
  });

  it('passes the complete connection form to onConnect', () => {
    const onConnect = vi.fn();
    render(
      <ServerDialog kind={trino} onConnect={onConnect} onClose={vi.fn()} />,
    );

    changeLabel('Server', 'warehouse.example.com');
    changeLabel('Catalog', 'sales');
    changeLabel('Schema', 'analytics');
    changeLabel('Username', 'alice');
    changeLabel('Password', 's3cret');

    fireEvent.click(signInButton());

    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith({
      kind: 'trino',
      host: 'warehouse.example.com',
      port: 8080,
      database: 'sales',
      schema: 'analytics',
      user: 'alice',
      password: 's3cret',
      secretRef: '',
      identity: 'none',
      initialSql: '',
      options: {},
    });
  });

  it('uses initial SQL identity without sending stored credential fields', () => {
    const onConnect = vi.fn();
    const initialSql = "ALTER SESSION SET NLS_DATE_FORMAT = ''YYYY-MM-DD''";

    render(
      <ServerDialog kind={exasol} onConnect={onConnect} onClose={vi.fn()} />,
    );

    changeLabel('Server', 'exasol.example.com');
    changeLabel('Database', 'warehouse');
    changeLabel('Username', 'unused');
    changeLabel('Password', 'unused-secret');
    fireEvent.click(screen.getByRole('radio', { name: 'Viewer identity' }));
    changeLabel('Initial SQL', initialSql);

    fireEvent.click(signInButton());

    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'exasol',
        identity: 'initial_sql',
        initialSql,
        user: '',
        password: '',
      }),
    );
  });

  it('closes without connecting when Cancel is chosen', () => {
    const onConnect = vi.fn();
    const onClose = vi.fn();
    render(
      <ServerDialog kind={trino} onConnect={onConnect} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('prefills an initial connection but always clears its password', () => {
    const onConnect = vi.fn();
    render(
      <ServerDialog
        kind={trino}
        initial={savedConnection()}
        onConnect={onConnect}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Server')).toHaveValue('saved.example.com');
    expect(screen.getByLabelText('Port')).toHaveValue(8443);
    expect(screen.getByLabelText('Catalog')).toHaveValue('saved_catalog');
    expect(screen.getByLabelText('Schema')).toHaveValue('saved_schema');
    expect(screen.getByLabelText('Username')).toHaveValue('saved_user');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByTestId('ds-password-hint')).toHaveTextContent(
      'Leave empty to keep the saved credentials',
    );

    fireEvent.click(signInButton());
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'saved.example.com',
        port: 8443,
        database: 'saved_catalog',
        schema: 'saved_schema',
        user: 'saved_user',
        password: '',
        credentials: 'embedded',
        options: { ssl: true },
      }),
    );
  });

  it('prompts for viewer credentials without user or password fields', () => {
    const onConnect = vi.fn();
    render(
      <ServerDialog kind={trino} onConnect={onConnect} onClose={vi.fn()} />,
    );

    changeLabel('Server', 'warehouse.example.com');
    changeLabel('Catalog', 'sales');
    changeLabel('Username', 'unused');
    changeLabel('Password', 'unused-secret');
    fireEvent.click(
      screen.getByRole('radio', {
        name: 'Ask users for their own username and password',
      }),
    );

    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    fireEvent.click(signInButton());

    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: 'prompt',
        user: '',
        password: '',
      }),
    );
  });
});
