// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { SsoView } from '../sso';

const SITE_ROLES = [
  'Viewer',
  'Explorer',
  'ExplorerCanPublish',
  'Creator',
  'SiteAdministratorExplorer',
  'SiteAdministratorCreator',
  'Unlicensed',
] as const;

const REDIRECT_PATH = '/api/server/auth/sso/oidc/callback';
const DEFAULT_ROLE: SiteRole = 'Viewer';

type SiteRole = (typeof SITE_ROLES)[number];

type TextKey =
  | 'discoveryUrl'
  | 'clientId'
  | 'clientSecret'
  | 'scopes'
  | 'usernameClaim'
  | 'nameClaim'
  | 'emailClaim'
  | 'groupsClaim'
  | 'domain'
  | 'label'
  | 'publicUrl';

type TextValues = Record<TextKey, string>;

interface TextField {
  key: TextKey;
  label: string;
  inputId: string;
  testId: string;
  type: 'text' | 'password';
}

const TEXT_FIELDS: readonly TextField[] = [
  {
    key: 'discoveryUrl',
    label: 'Discovery URL',
    inputId: 'sso-oidc-discovery-input',
    testId: 'sso-oidc-discovery',
    type: 'text',
  },
  {
    key: 'clientId',
    label: 'Client ID',
    inputId: 'sso-oidc-client-id-input',
    testId: 'sso-oidc-client-id',
    type: 'text',
  },
  {
    key: 'clientSecret',
    label: 'Client secret',
    inputId: 'sso-oidc-client-secret-input',
    testId: 'sso-oidc-client-secret',
    type: 'password',
  },
  {
    key: 'scopes',
    label: 'Scopes',
    inputId: 'sso-oidc-scopes-input',
    testId: 'sso-oidc-scopes',
    type: 'text',
  },
  {
    key: 'usernameClaim',
    label: 'Username claim',
    inputId: 'sso-oidc-username-claim-input',
    testId: 'sso-oidc-username-claim',
    type: 'text',
  },
  {
    key: 'nameClaim',
    label: 'Full name claim',
    inputId: 'sso-oidc-name-claim-input',
    testId: 'sso-oidc-name-claim',
    type: 'text',
  },
  {
    key: 'emailClaim',
    label: 'Email claim',
    inputId: 'sso-oidc-email-claim-input',
    testId: 'sso-oidc-email-claim',
    type: 'text',
  },
  {
    key: 'groupsClaim',
    label: 'Groups claim',
    inputId: 'sso-oidc-groups-claim-input',
    testId: 'sso-oidc-groups-claim',
    type: 'text',
  },
  {
    key: 'domain',
    label: 'Domain',
    inputId: 'sso-oidc-domain-input',
    testId: 'sso-oidc-domain',
    type: 'text',
  },
  {
    key: 'label',
    label: 'Label on the sign-in button',
    inputId: 'sso-oidc-label-input',
    testId: 'sso-oidc-label',
    type: 'text',
  },
  {
    key: 'publicUrl',
    label: 'Public URL',
    inputId: 'sso-oidc-public-url-input',
    testId: 'sso-oidc-public-url',
    type: 'text',
  },
];

function configString(
  config: SsoView['config'],
  key: string,
): string | undefined {
  const value = config[key];
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === 'string' ? value : String(value);
}

function initialTextValues(view: SsoView): TextValues {
  const config = view.config;
  return {
    discoveryUrl: configString(config, 'discoveryUrl') ?? '',
    clientId: configString(config, 'clientId') ?? '',
    clientSecret: '',
    scopes: configString(config, 'scopes') ?? 'openid profile email',
    usernameClaim:
      configString(config, 'usernameClaim') ?? 'preferred_username',
    nameClaim: configString(config, 'nameClaim') ?? 'name',
    emailClaim: configString(config, 'emailClaim') ?? 'email',
    groupsClaim: configString(config, 'groupsClaim') ?? 'groups',
    domain: configString(config, 'domain') ?? '',
    label: configString(config, 'label') ?? '',
    publicUrl: configString(config, 'publicUrl') ?? '',
  };
}

function initialDefaultRole(view: SsoView): SiteRole {
  const value = view.config.defaultRole;
  if (
    typeof value === 'string' &&
    SITE_ROLES.includes(value as SiteRole)
  ) {
    return value as SiteRole;
  }
  return DEFAULT_ROLE;
}

function redirectUri(publicUrl: string): string {
  const configuredBase = publicUrl.replace(/\/+$/, '');
  const base = configuredBase.length > 0
    ? configuredBase
    : window.location.origin;
  return `${base}${REDIRECT_PATH}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

export function OidcCard({
  view,
  onSaved,
}: {
  view: SsoView;
  onSaved: (view: SsoView) => void;
}) {
  const { show } = useToast();
  const [enabled, setEnabled] = useState(view.enabled);
  const [values, setValues] = useState<TextValues>(() =>
    initialTextValues(view),
  );
  const [defaultRole, setDefaultRole] = useState<SiteRole>(() =>
    initialDefaultRole(view),
  );
  const [issuer, setIssuer] = useState('');
  const [error, setError] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [saving, setSaving] = useState(false);

  function updateValue(key: TextKey, value: string): void {
    setValues((current) => {
      const next: TextValues = { ...current };
      next[key] = value;
      return next;
    });
  }

  async function handleDiscover(): Promise<void> {
    if (discovering) {
      return;
    }

    setError('');
    setIssuer('');
    setDiscovering(true);
    try {
      const result = await serverApi.discoverOidc(values.discoveryUrl);
      setIssuer(result.issuer);
    } catch (discoveryError) {
      setError(errorMessage(discoveryError));
    } finally {
      setDiscovering(false);
    }
  }

  async function handleSave(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (saving) {
      return;
    }

    const { clientSecret, ...textConfig } = values;
    const config: Record<string, unknown> = {
      ...textConfig,
      defaultRole,
    };
    if (clientSecret.length > 0) {
      config.clientSecret = clientSecret;
    }

    setError('');
    setSaving(true);
    try {
      const result = await serverApi.saveSso('oidc', enabled, config);
      show('OpenID Connect settings saved', 'success');
      onSaved(result);
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="srv-sso-card srv-sso-oidc-card"
      data-testid="sso-oidc"
      aria-labelledby="sso-oidc-title"
    >
      <header className="srv-sso-card-header">
        <h2 className="srv-sso-card-title" id="sso-oidc-title">
          OpenID Connect
        </h2>
      </header>

      <form
        className="srv-sso-form"
        noValidate
        onSubmit={(event) => {
          void handleSave(event);
        }}
      >
        <div className="srv-sso-enabled">
          <input
            id="sso-oidc-enabled-input"
            data-testid="sso-oidc-enabled"
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <label
            className="srv-sso-checkbox-label"
            htmlFor="sso-oidc-enabled-input"
          >
            Enabled
          </label>
        </div>

        <div className="srv-sso-fields">
          {TEXT_FIELDS.map((field) => (
            <div className="srv-sso-field" key={field.key}>
              <label htmlFor={field.inputId}>{field.label}</label>
              <input
                id={field.inputId}
                name={field.key}
                data-testid={field.testId}
                type={field.type}
                value={values[field.key]}
                placeholder={
                  field.key === 'clientSecret' &&
                  view.config.hasClientSecret === true
                    ? 'Unchanged'
                    : undefined
                }
                autoComplete={
                  field.type === 'password' ? 'new-password' : 'off'
                }
                onChange={(event) =>
                  updateValue(field.key, event.target.value)
                }
              />
            </div>
          ))}

          <div className="srv-sso-field">
            <label htmlFor="sso-oidc-role-input">Default role</label>
            <select
              id="sso-oidc-role-input"
              name="defaultRole"
              data-testid="sso-oidc-role"
              value={defaultRole}
              onChange={(event) =>
                setDefaultRole(event.target.value as SiteRole)
              }
            >
              {SITE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>

          <div className="srv-sso-field">
            <label htmlFor="sso-oidc-redirect-input">Redirect URI</label>
            <input
              id="sso-oidc-redirect-input"
              data-testid="sso-oidc-redirect"
              type="text"
              value={redirectUri(values.publicUrl)}
              readOnly
            />
          </div>
        </div>

        {error.length > 0 ? (
          <p
            className="srv-sso-error"
            data-testid="sso-oidc-error"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        {issuer.length > 0 ? (
          <p className="srv-sso-issuer" data-testid="sso-oidc-issuer">
            Issuer: {issuer}
          </p>
        ) : null}

        <div className="srv-sso-actions">
          <button
            type="button"
            className="srv-btn srv-btn-quiet"
            data-testid="sso-oidc-discover"
            disabled={discovering || saving}
            aria-busy={discovering}
            onClick={() => {
              void handleDiscover();
            }}
          >
            {discovering ? 'Testing…' : 'Test discovery'}
          </button>
          <button
            type="submit"
            className="srv-btn srv-btn-primary"
            data-testid="sso-oidc-save"
            disabled={saving}
            aria-busy={saving}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  );
}
