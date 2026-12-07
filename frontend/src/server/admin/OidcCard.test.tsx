// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { ApiError, serverApi } from '../serverApi';
import type { SsoView } from '../sso';
import { OidcCard } from './OidcCard';

vi.mock('../serverApi', () => {
  class ApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  return {
    ApiError,
    serverApi: {
      discoverOidc: vi.fn(),
      saveSso: vi.fn(),
    },
  };
});

const discoverOidcMock = vi.mocked(serverApi.discoverOidc);
const saveSsoMock = vi.mocked(serverApi.saveSso);

const SITE_ROLES = [
  'Viewer',
  'Explorer',
  'ExplorerCanPublish',
  'Creator',
  'SiteAdministratorExplorer',
  'SiteAdministratorCreator',
  'Unlicensed',
];

const REDIRECT_PATH = '/api/server/auth/sso/oidc/callback';

function makeView(
  config: Record<string, unknown> = {},
  enabled = false,
): SsoView {
  return {
    enabled,
    configured: true,
    config,
  };
}

function renderCard(view: SsoView = makeView()) {
  const onSaved = vi.fn();
  render(
    <ToastProvider>
      <OidcCard view={view} onSaved={onSaved} />
    </ToastProvider>,
  );
  return { onSaved };
}

function setValue(testId: string, value: string): void {
  fireEvent.change(screen.getByTestId(testId), {
    target: { value },
  });
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('OidcCard', () => {
  beforeEach(() => {
    discoverOidcMock.mockReset();
    saveSsoMock.mockReset();
  });

  it('renders labelled controls, defaults and every site role', () => {
    renderCard();

    expect(screen.getByTestId('sso-oidc')).toHaveClass('srv-sso-card');
    expect(
      screen.getByRole('heading', { name: 'OpenID Connect' }),
    ).toBeInTheDocument();

    const enabled = screen.getByTestId('sso-oidc-enabled');
    expect(screen.getByLabelText('Enabled')).toBe(enabled);
    expect(enabled).not.toBeChecked();

    const fields = [
      ['Discovery URL', 'sso-oidc-discovery'],
      ['Client ID', 'sso-oidc-client-id'],
      ['Client secret', 'sso-oidc-client-secret'],
      ['Scopes', 'sso-oidc-scopes'],
      ['Username claim', 'sso-oidc-username-claim'],
      ['Full name claim', 'sso-oidc-name-claim'],
      ['Email claim', 'sso-oidc-email-claim'],
      ['Groups claim', 'sso-oidc-groups-claim'],
      ['Domain', 'sso-oidc-domain'],
      ['Label on the sign-in button', 'sso-oidc-label'],
      ['Public URL', 'sso-oidc-public-url'],
    ] as const;

    for (const [label, testId] of fields) {
      expect(screen.getByLabelText(label)).toBe(screen.getByTestId(testId));
    }

    expect(screen.getByTestId('sso-oidc-discovery')).toHaveValue('');
    expect(screen.getByTestId('sso-oidc-client-id')).toHaveValue('');
    expect(screen.getByTestId('sso-oidc-scopes')).toHaveValue(
      'openid profile email',
    );
    expect(screen.getByTestId('sso-oidc-username-claim')).toHaveValue(
      'preferred_username',
    );
    expect(screen.getByTestId('sso-oidc-name-claim')).toHaveValue('name');
    expect(screen.getByTestId('sso-oidc-email-claim')).toHaveValue('email');
    expect(screen.getByTestId('sso-oidc-groups-claim')).toHaveValue('groups');
    expect(screen.getByTestId('sso-oidc-domain')).toHaveValue('');
    expect(screen.getByTestId('sso-oidc-label')).toHaveValue('');
    expect(screen.getByTestId('sso-oidc-public-url')).toHaveValue('');

    const secret = screen.getByTestId('sso-oidc-client-secret');
    expect(secret).toHaveAttribute('type', 'password');
    expect(secret).toHaveValue('');
    expect(secret).not.toHaveAttribute('placeholder');

    const role = screen.getByTestId('sso-oidc-role');
    expect(screen.getByLabelText('Default role')).toBe(role);
    expect(role).toHaveValue('Viewer');
    expect(
      within(role).getAllByRole('option').map((option) => option.textContent),
    ).toEqual(SITE_ROLES);

    const redirect = screen.getByTestId('sso-oidc-redirect');
    expect(screen.getByLabelText('Redirect URI')).toBe(redirect);
    expect(redirect).toHaveAttribute('readonly');
    expect(redirect).toHaveValue(
      `${window.location.origin}${REDIRECT_PATH}`,
    );

    expect(screen.getByTestId('sso-oidc-discover')).toHaveTextContent(
      'Test discovery',
    );
    expect(screen.getByTestId('sso-oidc-save')).toHaveTextContent('Save');
    expect(screen.queryByTestId('sso-oidc-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sso-oidc-issuer')).not.toBeInTheDocument();
  });

  it('initializes fields from the view without exposing the client secret', () => {
    renderCard(
      makeView(
        {
          discoveryUrl:
            'https://idp.example.test/.well-known/openid-configuration',
          clientId: 'chartlane-client',
          hasClientSecret: true,
          scopes: 'openid profile groups',
          usernameClaim: 'sub',
          nameClaim: 'display_name',
          emailClaim: 'mail',
          groupsClaim: 'roles',
          domain: 'example.test',
          label: 'Example SSO',
          publicUrl: 'https://chartlane.example.test/',
          defaultRole: 'SiteAdministratorCreator',
        },
        true,
      ),
    );

    expect(screen.getByTestId('sso-oidc-enabled')).toBeChecked();

    const expectedValues: Array<[string, string]> = [
      [
        'sso-oidc-discovery',
        'https://idp.example.test/.well-known/openid-configuration',
      ],
      ['sso-oidc-client-id', 'chartlane-client'],
      ['sso-oidc-scopes', 'openid profile groups'],
      ['sso-oidc-username-claim', 'sub'],
      ['sso-oidc-name-claim', 'display_name'],
      ['sso-oidc-email-claim', 'mail'],
      ['sso-oidc-groups-claim', 'roles'],
      ['sso-oidc-domain', 'example.test'],
      ['sso-oidc-label', 'Example SSO'],
      ['sso-oidc-public-url', 'https://chartlane.example.test/'],
    ];

    for (const [testId, value] of expectedValues) {
      expect(screen.getByTestId(testId)).toHaveValue(value);
    }

    const secret = screen.getByTestId('sso-oidc-client-secret');
    expect(secret).toHaveValue('');
    expect(secret).toHaveAttribute('placeholder', 'Unchanged');
    expect(screen.getByTestId('sso-oidc-role')).toHaveValue(
      'SiteAdministratorCreator',
    );
    expect(screen.getByTestId('sso-oidc-redirect')).toHaveValue(
      `https://chartlane.example.test${REDIRECT_PATH}`,
    );
  });

  it('updates the redirect URI from the public URL and removes trailing slashes', () => {
    renderCard();

    setValue('sso-oidc-public-url', 'https://chartlane.example.test/');
    expect(screen.getByTestId('sso-oidc-redirect')).toHaveValue(
      `https://chartlane.example.test${REDIRECT_PATH}`,
    );

    setValue('sso-oidc-public-url', 'https://chartlane.example.test/base/');
    expect(screen.getByTestId('sso-oidc-redirect')).toHaveValue(
      `https://chartlane.example.test/base${REDIRECT_PATH}`,
    );

    setValue('sso-oidc-public-url', '');
    expect(screen.getByTestId('sso-oidc-redirect')).toHaveValue(
      `${window.location.origin}${REDIRECT_PATH}`,
    );
  });

  it('tests the entered discovery URL and displays the issuer', async () => {
    const discoveryUrl =
      'https://idp.example.test/.well-known/openid-configuration';
    discoverOidcMock.mockResolvedValue({
      issuer: 'https://idp.example.test',
      authorizationEndpoint: 'https://idp.example.test/authorize',
      tokenEndpoint: 'https://idp.example.test/token',
      jwksUri: 'https://idp.example.test/keys',
    });
    renderCard(makeView({ discoveryUrl: 'https://old.example.test' }));

    setValue('sso-oidc-discovery', discoveryUrl);
    fireEvent.click(screen.getByTestId('sso-oidc-discover'));

    expect(await screen.findByTestId('sso-oidc-issuer')).toHaveTextContent(
      'Issuer: https://idp.example.test',
    );
    expect(discoverOidcMock).toHaveBeenCalledTimes(1);
    expect(discoverOidcMock).toHaveBeenCalledWith(discoveryUrl);
    expect(screen.queryByTestId('sso-oidc-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('sso-oidc-discover')).toBeEnabled();
  });

  it('shows discovery API errors in the alert element', async () => {
    const discoveryUrl =
      'https://idp.example.test/.well-known/openid-configuration';
    discoverOidcMock.mockRejectedValue(
      new ApiError(502, 'Identity provider could not be reached'),
    );
    renderCard(makeView({ discoveryUrl }));

    fireEvent.click(screen.getByTestId('sso-oidc-discover'));

    const alert = await screen.findByTestId('sso-oidc-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Identity provider could not be reached');
    expect(screen.getByRole('alert')).toBe(alert);
    expect(screen.queryByTestId('sso-oidc-issuer')).not.toBeInTheDocument();
    expect(discoverOidcMock).toHaveBeenCalledWith(discoveryUrl);
    expect(screen.getByTestId('sso-oidc-discover')).toBeEnabled();
  });

  it('saves all values, shows a success toast and returns the saved view', async () => {
    const result = makeView({ hasClientSecret: true }, true);
    saveSsoMock.mockResolvedValue(result);
    const { onSaved } = renderCard();

    fireEvent.click(screen.getByTestId('sso-oidc-enabled'));

    const enteredValues: Array<[string, string]> = [
      [
        'sso-oidc-discovery',
        'https://idp.example.test/.well-known/openid-configuration',
      ],
      ['sso-oidc-client-id', 'chartlane-client'],
      ['sso-oidc-client-secret', 'very-secret'],
      ['sso-oidc-scopes', 'openid profile email groups'],
      ['sso-oidc-username-claim', 'sub'],
      ['sso-oidc-name-claim', 'full_name'],
      ['sso-oidc-email-claim', 'work_email'],
      ['sso-oidc-groups-claim', 'teams'],
      ['sso-oidc-domain', 'example.test'],
      ['sso-oidc-label', 'Sign in with Example'],
      ['sso-oidc-public-url', 'https://chartlane.example.test/'],
    ];
    for (const [testId, value] of enteredValues) {
      setValue(testId, value);
    }
    setValue('sso-oidc-role', 'ExplorerCanPublish');

    const save = screen.getByTestId('sso-oidc-save');
    fireEvent.click(save);

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(result));

    expect(saveSsoMock).toHaveBeenCalledTimes(1);
    expect(saveSsoMock).toHaveBeenCalledWith('oidc', true, {
      discoveryUrl:
        'https://idp.example.test/.well-known/openid-configuration',
      clientId: 'chartlane-client',
      clientSecret: 'very-secret',
      scopes: 'openid profile email groups',
      usernameClaim: 'sub',
      nameClaim: 'full_name',
      emailClaim: 'work_email',
      groupsClaim: 'teams',
      domain: 'example.test',
      label: 'Sign in with Example',
      publicUrl: 'https://chartlane.example.test/',
      defaultRole: 'ExplorerCanPublish',
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('toast')).toHaveTextContent(
      'OpenID Connect settings saved',
    );
    expect(screen.queryByTestId('sso-oidc-error')).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it('omits an empty client secret while preserving an existing secret', async () => {
    const result = makeView({ hasClientSecret: true });
    saveSsoMock.mockResolvedValue(result);
    const { onSaved } = renderCard(makeView({ hasClientSecret: true }));

    expect(screen.getByTestId('sso-oidc-client-secret')).toHaveAttribute(
      'placeholder',
      'Unchanged',
    );
    fireEvent.click(screen.getByTestId('sso-oidc-save'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(result));

    expect(saveSsoMock).toHaveBeenCalledWith('oidc', false, {
      discoveryUrl: '',
      clientId: '',
      scopes: 'openid profile email',
      usernameClaim: 'preferred_username',
      nameClaim: 'name',
      emailClaim: 'email',
      groupsClaim: 'groups',
      domain: '',
      label: '',
      publicUrl: '',
      defaultRole: 'Viewer',
    });
  });

  it('shows save API errors without calling onSaved', async () => {
    saveSsoMock.mockRejectedValue(
      new ApiError(422, 'Client ID is required'),
    );
    const { onSaved } = renderCard();

    const save = screen.getByTestId('sso-oidc-save');
    fireEvent.click(save);

    const alert = await screen.findByTestId('sso-oidc-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Client ID is required');
    expect(screen.getByRole('alert')).toBe(alert);
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it('disables Save and prevents duplicate submissions while saving', async () => {
    const pending = deferred<SsoView>();
    const result = makeView({}, true);
    saveSsoMock.mockReturnValue(pending.promise);
    const { onSaved } = renderCard();

    const save = screen.getByTestId('sso-oidc-save');
    fireEvent.click(save);

    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(saveSsoMock).toHaveBeenCalledTimes(1);

    pending.resolve(result);

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(result));
    expect(saveSsoMock).toHaveBeenCalledTimes(1);
    expect(save).toBeEnabled();
  });
});
