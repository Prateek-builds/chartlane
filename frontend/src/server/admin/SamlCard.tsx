// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { ApiError, serverApi } from '../serverApi';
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

type SiteRole = (typeof SITE_ROLES)[number];

type SamlTextKey =
  | 'usernameAttribute'
  | 'nameAttribute'
  | 'emailAttribute'
  | 'groupsAttribute'
  | 'domain'
  | 'label'
  | 'publicUrl';

type SamlTextValues = Record<SamlTextKey, string>;

interface TextFieldDefinition {
  key: SamlTextKey;
  label: string;
  inputId: string;
  testId: string;
}

const TEXT_FIELDS: TextFieldDefinition[] = [
  {
    key: 'usernameAttribute',
    label: 'Username attribute (empty = NameID)',
    inputId: 'sso-saml-username-attribute',
    testId: 'sso-saml-username-attr',
  },
  {
    key: 'nameAttribute',
    label: 'Full name attribute',
    inputId: 'sso-saml-name-attribute',
    testId: 'sso-saml-name-attr',
  },
  {
    key: 'emailAttribute',
    label: 'Email attribute',
    inputId: 'sso-saml-email-attribute',
    testId: 'sso-saml-email-attr',
  },
  {
    key: 'groupsAttribute',
    label: 'Groups attribute',
    inputId: 'sso-saml-groups-attribute',
    testId: 'sso-saml-groups-attr',
  },
  {
    key: 'domain',
    label: 'Domain',
    inputId: 'sso-saml-domain-input',
    testId: 'sso-saml-domain',
  },
  {
    key: 'label',
    label: 'Label on the sign-in button',
    inputId: 'sso-saml-label-input',
    testId: 'sso-saml-label',
  },
  {
    key: 'publicUrl',
    label: 'Public URL',
    inputId: 'sso-saml-public-url-input',
    testId: 'sso-saml-public-url',
  },
];

function configString(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

function textValuesFromView(view: SsoView): SamlTextValues {
  return {
    usernameAttribute: configString(view.config.usernameAttribute),
    nameAttribute: configString(view.config.nameAttribute),
    emailAttribute: configString(view.config.emailAttribute),
    groupsAttribute: configString(view.config.groupsAttribute),
    domain: configString(view.config.domain),
    label: configString(view.config.label),
    publicUrl: configString(view.config.publicUrl),
  };
}

function defaultRoleFromView(view: SsoView): SiteRole {
  const configuredRole = configString(view.config.defaultRole);
  return (SITE_ROLES as readonly string[]).includes(configuredRole)
    ? (configuredRole as SiteRole)
    : 'Viewer';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

export function SamlCard({
  view,
  onSaved,
}: {
  view: SsoView;
  onSaved: (view: SsoView) => void;
}) {
  const { show } = useToast();
  const [enabled, setEnabled] = useState(view.enabled);
  const [textValues, setTextValues] = useState<SamlTextValues>(() =>
    textValuesFromView(view),
  );
  const [defaultRole, setDefaultRole] = useState<SiteRole>(() =>
    defaultRoleFromView(view),
  );
  const [metadataXml, setMetadataXml] = useState(() =>
    configString(view.config.idpMetadataXml),
  );
  const [idpEntityId, setIdpEntityId] = useState(() =>
    configString(view.config.idpEntityId),
  );
  const [idpSsoUrl, setIdpSsoUrl] = useState(() =>
    configString(view.config.idpSsoUrl),
  );
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const publicBase =
    textValues.publicUrl.trim().replace(/\/+$/, '') || window.location.origin;
  const metadataUrl = `${publicBase}/api/server/auth/sso/saml/metadata`;
  const acsUrl = `${publicBase}/api/server/auth/sso/saml/acs`;

  async function handleMetadataFile(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      setMetadataXml(content);
      setError('');
    } catch (fileError) {
      show(errorMessage(fileError), 'error');
    }
  }

  async function handleParse(): Promise<void> {
    if (parsing) {
      return;
    }

    setError('');
    setParsing(true);
    try {
      const fields = await serverApi.parseSamlMetadata(metadataXml);
      setIdpEntityId(fields.idpEntityId);
      setIdpSsoUrl(fields.idpSsoUrl);
    } catch (parseError) {
      if (parseError instanceof ApiError) {
        setError(parseError.message);
      } else {
        show(errorMessage(parseError), 'error');
      }
    } finally {
      setParsing(false);
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) {
      return;
    }

    const config: Record<string, unknown> = {
      ...textValues,
      defaultRole,
    };
    if (metadataXml.trim().length > 0) {
      config.idpMetadataXml = metadataXml;
    }

    setError('');
    setSaving(true);
    try {
      const result = await serverApi.saveSso('saml', enabled, config);
      show('SAML settings saved', 'success');
      onSaved(result);
    } catch (saveError) {
      if (saveError instanceof ApiError) {
        setError(saveError.message);
      } else {
        show(errorMessage(saveError), 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="srv-admin-card srv-saml-card"
      data-testid="sso-saml"
      aria-labelledby="sso-saml-title"
    >
      <h2 className="srv-saml-title" id="sso-saml-title">
        SAML 2.0
      </h2>

      <form
        className="srv-saml-form"
        noValidate
        onSubmit={(event) => {
          void handleSave(event);
        }}
      >
        <div className="srv-saml-field srv-saml-checkbox-field">
          <input
            id="sso-saml-enabled-input"
            data-testid="sso-saml-enabled"
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <label htmlFor="sso-saml-enabled-input">Enabled</label>
        </div>

        <div className="srv-saml-field">
          <label htmlFor="sso-saml-metadata-xml-input">IdP metadata XML</label>
          <textarea
            id="sso-saml-metadata-xml-input"
            data-testid="sso-saml-metadata-xml"
            rows={8}
            value={metadataXml}
            spellCheck={false}
            onChange={(event) => setMetadataXml(event.target.value)}
          />
        </div>

        <div className="srv-saml-field">
          <label htmlFor="sso-saml-metadata-file-input">Metadata XML file</label>
          <input
            id="sso-saml-metadata-file-input"
            data-testid="sso-saml-metadata-file"
            type="file"
            accept=".xml"
            onChange={(event) => {
              void handleMetadataFile(event);
            }}
          />
        </div>

        <div className="srv-saml-actions">
          <button
            type="button"
            className="srv-btn srv-btn-quiet"
            data-testid="sso-saml-parse"
            disabled={parsing}
            onClick={() => {
              void handleParse();
            }}
          >
            {parsing ? 'Reading…' : 'Read metadata'}
          </button>
        </div>

        <div className="srv-saml-idp-summary">
          <div className="srv-saml-field">
            <label htmlFor="sso-saml-idp-entity-input">IdP entity ID</label>
            <input
              id="sso-saml-idp-entity-input"
              data-testid="sso-saml-entity"
              type="text"
              value={idpEntityId}
              readOnly
            />
          </div>
          <div className="srv-saml-field">
            <label htmlFor="sso-saml-idp-sso-url-input">IdP SSO URL</label>
            <input
              id="sso-saml-idp-sso-url-input"
              data-testid="sso-saml-sso-url"
              type="text"
              value={idpSsoUrl}
              readOnly
            />
          </div>
        </div>

        {TEXT_FIELDS.map((field) => (
          <div className="srv-saml-field" key={field.key}>
            <label htmlFor={field.inputId}>{field.label}</label>
            <input
              id={field.inputId}
              data-testid={field.testId}
              type="text"
              autoComplete="off"
              value={textValues[field.key]}
              onChange={(event) => {
                const value = event.target.value;
                setTextValues((current) => ({
                  ...current,
                  [field.key]: value,
                }));
              }}
            />
          </div>
        ))}

        <div className="srv-saml-field">
          <label htmlFor="sso-saml-role-input">Default role</label>
          <select
            id="sso-saml-role-input"
            data-testid="sso-saml-role"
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

        <fieldset className="srv-saml-sp">
          <legend>Values to give the IdP</legend>
          <div className="srv-saml-field">
            <label htmlFor="sso-saml-sp-entity-input">Entity ID</label>
            <input
              id="sso-saml-sp-entity-input"
              data-testid="sso-saml-sp-entity"
              type="text"
              value={metadataUrl}
              readOnly
            />
          </div>
          <div className="srv-saml-field">
            <label htmlFor="sso-saml-acs-input">ACS URL</label>
            <input
              id="sso-saml-acs-input"
              data-testid="sso-saml-acs"
              type="text"
              value={acsUrl}
              readOnly
            />
          </div>
          <a
            className="srv-saml-sp-metadata-link"
            data-testid="sso-saml-sp-metadata-link"
            href={metadataUrl}
            target="_blank"
            rel="noreferrer"
          >
            SP metadata
          </a>
        </fieldset>

        {error.length > 0 ? (
          <p
            className="srv-saml-error"
            data-testid="sso-saml-error"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        <div className="srv-saml-actions">
          <button
            type="submit"
            className="srv-btn srv-btn-primary"
            data-testid="sso-saml-save"
            disabled={saving}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  );
}
