// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { SsoOverview, SsoView } from '../sso';
import { SsoPage } from './SsoPage';

interface CardProps {
  view: SsoView;
  onSaved: (view: SsoView) => void;
}

vi.mock('../serverApi', () => ({
  serverApi: {
    ssoOverview: vi.fn(),
  },
}));

vi.mock('../session', () => ({
  useSession: vi.fn(),
}));

vi.mock('../components/Toast', () => ({
  useToast: vi.fn(),
}));

vi.mock('./SamlCard', () => ({
  SamlCard: ({ view, onSaved }: CardProps) => (
    <div data-testid="saml-card">
      <span data-testid="saml-state">
        {view.enabled ? 'enabled' : 'disabled'}
      </span>
      <button
        type="button"
        data-testid="saml-save"
        onClick={() =>
          onSaved({
            ...view,
            enabled: !view.enabled,
            configured: true,
          })
        }
      >
        Save SAML
      </button>
    </div>
  ),
}));

vi.mock('./OidcCard', () => ({
  OidcCard: ({ view, onSaved }: CardProps) => (
    <div data-testid="oidc-card">
      <span data-testid="oidc-state">
        {view.enabled ? 'enabled' : 'disabled'}
      </span>
      <button
        type="button"
        data-testid="oidc-save"
        onClick={() =>
          onSaved({
            ...view,
            enabled: !view.enabled,
            configured: true,
          })
        }
      >
        Save OIDC
      </button>
    </div>
  ),
}));

const ssoOverviewMock = vi.mocked(serverApi.ssoOverview);
const useSessionMock = vi.mocked(useSession);
const useToastMock = vi.mocked(useToast);
const showToast = vi.fn();

function mockSession(serverAdmin: boolean): void {
  useSessionMock.mockReturnValue({
    me: {
      user: {
        serverAdmin,
      },
    },
  } as unknown as ReturnType<typeof useSession>);
}

function makeOverview(): SsoOverview {
  return {
    saml: {
      enabled: false,
      configured: true,
      config: {
        idpEntityId: 'urn:example:idp',
      },
    },
    oidc: {
      enabled: true,
      configured: true,
      config: {
        issuer: 'https://identity.example.com',
        hasClientSecret: false,
      },
    },
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockSession(true);
  useToastMock.mockReturnValue({
    show: showToast,
  } as unknown as ReturnType<typeof useToast>);
});

afterEach(() => {
  cleanup();
});

describe('SsoPage', () => {
  it('requires a server administrator and does not load the overview', () => {
    mockSession(false);

    render(<SsoPage />);

    expect(screen.getByTestId('sso-forbidden')).toHaveTextContent(
      'Server administrator required',
    );
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sso-page')).not.toBeInTheDocument();
    expect(ssoOverviewMock).not.toHaveBeenCalled();
  });

  it('shows the loading state before rendering the overview', async () => {
    const pending = deferred<SsoOverview>();
    ssoOverviewMock.mockReturnValue(pending.promise);

    render(<SsoPage />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(screen.queryByTestId('sso-page')).not.toBeInTheDocument();
    expect(ssoOverviewMock).toHaveBeenCalledTimes(1);

    pending.resolve(makeOverview());

    expect(await screen.findByTestId('sso-page')).toBeInTheDocument();
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Single sign-on' }),
    ).toBeInTheDocument();
  });

  it('shows an alert and an error toast when the overview fails to load', async () => {
    ssoOverviewMock.mockRejectedValue(new Error('Overview unavailable'));

    render(<SsoPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Overview unavailable',
    );
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sso-page')).not.toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith('Overview unavailable', 'error');
  });

  it('renders the introduction and both provider cards', async () => {
    ssoOverviewMock.mockResolvedValue(makeOverview());

    render(<SsoPage />);

    expect(await screen.findByTestId('sso-page')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Single sign-on' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Users sign in with your identity provider. Their groups are synced at every sign-in, like LDAP groups.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('saml-card')).toBeInTheDocument();
    expect(screen.getByTestId('oidc-card')).toBeInTheDocument();
    expect(screen.getByTestId('saml-state')).toHaveTextContent('disabled');
    expect(screen.getByTestId('oidc-state')).toHaveTextContent('enabled');
  });

  it('updates only the provider whose card was saved', async () => {
    ssoOverviewMock.mockResolvedValue(makeOverview());

    render(<SsoPage />);
    await screen.findByTestId('sso-page');

    fireEvent.click(screen.getByTestId('saml-save'));

    expect(screen.getByTestId('saml-state')).toHaveTextContent('enabled');
    expect(screen.getByTestId('oidc-state')).toHaveTextContent('enabled');

    fireEvent.click(screen.getByTestId('oidc-save'));

    expect(screen.getByTestId('saml-state')).toHaveTextContent('enabled');
    expect(screen.getByTestId('oidc-state')).toHaveTextContent('disabled');
    expect(ssoOverviewMock).toHaveBeenCalledTimes(1);
  });
});
