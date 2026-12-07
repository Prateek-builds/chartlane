// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { ApiError, serverApi } from '../serverApi';
import type { SsoView } from '../sso';
import { SamlCard } from './SamlCard';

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
      parseSamlMetadata: vi.fn(),
      saveSso: vi.fn(),
    },
  };
});

const parseSamlMetadataMock = vi.mocked(serverApi.parseSamlMetadata);
const saveSsoMock = vi.mocked(serverApi.saveSso);

const SITE_ROLES = [
  'Viewer',
  'Explorer',
  'ExplorerCanPublish',
  'Creator',
  'SiteAdministratorExplorer',
  'SiteAdministratorCreator',
  'Unlicensed',
] as const;

const EMPTY_TEXT_CONFIG = {
  usernameAttribute: '',
  nameAttribute: '',
  emailAttribute: '',
  groupsAttribute: '',
  domain: '',
  label: '',
  publicUrl: '',
} as const;

function createView(overrides: Partial<SsoView> = {}): SsoView {
  return {
    enabled: false,
    configured: false,
    config: {},
    ...overrides,
  };
}

function renderCard(view: SsoView = createView()) {
  const onSaved = vi.fn((_savedView: SsoView) => {});

  render(
    <ToastProvider>
      <SamlCard view={view} onSaved={onSaved} />
    </ToastProvider>,
  );

  return { onSaved };
}

describe('SamlCard', () => {
  beforeEach(() => {
    parseSamlMetadataMock.mockReset();
    saveSsoMock.mockReset();
  });

  it('renders the configured values, site roles and IdP URLs', () => {
    const metadataXml = '<EntityDescriptor entityID="urn:idp:initial" />';
    const publicUrl = 'https://chartlane.example.test///';
    const metadataUrl =
      'https://chartlane.example.test/api/server/auth/sso/saml/metadata';
    const acsUrl = 'https://chartlane.example.test/api/server/auth/sso/saml/acs';

    renderCard(
      createView({
        enabled: true,
        configured: true,
        config: {
          idpMetadataXml: metadataXml,
          idpEntityId: 'urn:idp:initial',
          idpSsoUrl: 'https://idp.example.test/sso',
          usernameAttribute: 'uid',
          nameAttribute: 'displayName',
          emailAttribute: 'mail',
          groupsAttribute: 'groups',
          domain: 'example.test',
          label: 'Corporate SAML',
          publicUrl,
          defaultRole: 'Creator',
        },
      }),
    );

    expect(screen.getByTestId('sso-saml')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'SAML 2.0' }),
    ).toBeInTheDocument();

    const enabled = screen.getByTestId('sso-saml-enabled');
    expect(screen.getByLabelText('Enabled')).toBe(enabled);
    expect(enabled).toBeChecked();

    expect(screen.getByLabelText('IdP metadata XML')).toBe(
      screen.getByTestId('sso-saml-metadata-xml'),
    );
    expect(screen.getByTestId('sso-saml-metadata-xml')).toHaveValue(
      metadataXml,
    );
    expect(screen.getByTestId('sso-saml-metadata-file')).toHaveAttribute(
      'accept',
      '.xml',
    );

    expect(screen.getByTestId('sso-saml-entity')).toHaveValue(
      'urn:idp:initial',
    );
    expect(screen.getByTestId('sso-saml-sso-url')).toHaveValue(
      'https://idp.example.test/sso',
    );

    const fields = [
      [
        'Username attribute (empty = NameID)',
        'sso-saml-username-attr',
        'uid',
      ],
      ['Full name attribute', 'sso-saml-name-attr', 'displayName'],
      ['Email attribute', 'sso-saml-email-attr', 'mail'],
      ['Groups attribute', 'sso-saml-groups-attr', 'groups'],
      ['Domain', 'sso-saml-domain', 'example.test'],
      ['Label on the sign-in button', 'sso-saml-label', 'Corporate SAML'],
      ['Public URL', 'sso-saml-public-url', publicUrl],
    ] as const;

    for (const [label, testId, value] of fields) {
      const input = screen.getByTestId(testId);
      expect(screen.getByLabelText(label)).toBe(input);
      expect(input).toHaveValue(value);
    }

    const roleSelect = screen.getByTestId('sso-saml-role');
    expect(screen.getByLabelText('Default role')).toBe(roleSelect);
    expect(roleSelect).toHaveValue('Creator');
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual([...SITE_ROLES]);

    expect(screen.getByLabelText('Entity ID')).toBe(
      screen.getByTestId('sso-saml-sp-entity'),
    );
    expect(screen.getByTestId('sso-saml-sp-entity')).toHaveValue(metadataUrl);
    expect(screen.getByLabelText('ACS URL')).toBe(
      screen.getByTestId('sso-saml-acs'),
    );
    expect(screen.getByTestId('sso-saml-acs')).toHaveValue(acsUrl);

    for (const testId of [
      'sso-saml-entity',
      'sso-saml-sso-url',
      'sso-saml-sp-entity',
      'sso-saml-acs',
    ]) {
      expect(screen.getByTestId(testId)).toHaveAttribute('readonly');
    }

    expect(screen.getByRole('link', { name: 'SP metadata' })).toHaveAttribute(
      'href',
      metadataUrl,
    );
  });

  it('defaults the role to Viewer and uses the window origin without a public URL', () => {
    renderCard();

    expect(screen.getByTestId('sso-saml-role')).toHaveValue('Viewer');

    const metadataUrl = `${window.location.origin}/api/server/auth/sso/saml/metadata`;
    const acsUrl = `${window.location.origin}/api/server/auth/sso/saml/acs`;
    expect(screen.getByTestId('sso-saml-sp-entity')).toHaveValue(metadataUrl);
    expect(screen.getByTestId('sso-saml-acs')).toHaveValue(acsUrl);
    expect(screen.getByRole('link', { name: 'SP metadata' })).toHaveAttribute(
      'href',
      metadataUrl,
    );

    fireEvent.change(screen.getByTestId('sso-saml-public-url'), {
      target: { value: 'https://public.example.test/' },
    });

    expect(screen.getByTestId('sso-saml-sp-entity')).toHaveValue(
      'https://public.example.test/api/server/auth/sso/saml/metadata',
    );
    expect(screen.getByTestId('sso-saml-acs')).toHaveValue(
      'https://public.example.test/api/server/auth/sso/saml/acs',
    );

    fireEvent.change(screen.getByTestId('sso-saml-public-url'), {
      target: { value: '' },
    });

    expect(screen.getByTestId('sso-saml-sp-entity')).toHaveValue(metadataUrl);
    expect(screen.getByTestId('sso-saml-acs')).toHaveValue(acsUrl);
  });

  it('reads a metadata file and parses the textarea contents', async () => {
    const xml = '<EntityDescriptor entityID="urn:idp:file" />';
    const file = new File(['unused'], 'idp.xml', { type: 'text/xml' });
    const readText = vi.fn(async () => xml);
    Object.defineProperty(file, 'text', { value: readText });

    parseSamlMetadataMock.mockResolvedValue({
      idpEntityId: 'urn:idp:parsed',
      idpSsoUrl: 'https://idp.example.test/parsed-sso',
      idpCertificate: 'certificate',
    });

    renderCard();

    fireEvent.change(screen.getByTestId('sso-saml-metadata-file'), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(screen.getByTestId('sso-saml-metadata-xml')).toHaveValue(xml),
    );
    expect(readText).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('sso-saml-parse'));

    await waitFor(() =>
      expect(screen.getByTestId('sso-saml-entity')).toHaveValue(
        'urn:idp:parsed',
      ),
    );
    expect(parseSamlMetadataMock).toHaveBeenCalledTimes(1);
    expect(parseSamlMetadataMock).toHaveBeenCalledWith(xml);
    expect(screen.getByTestId('sso-saml-sso-url')).toHaveValue(
      'https://idp.example.test/parsed-sso',
    );
    expect(screen.getByTestId('sso-saml-parse')).toBeEnabled();
  });

  it('saves the enabled state, text fields, role and metadata XML', async () => {
    const xml = '<EntityDescriptor entityID="urn:idp:saved" />';
    const savedView = createView({
      enabled: true,
      configured: true,
      config: {
        usernameAttribute: 'uid',
        defaultRole: 'Creator',
      },
    });
    saveSsoMock.mockResolvedValue(savedView);

    const { onSaved } = renderCard();

    fireEvent.click(screen.getByTestId('sso-saml-enabled'));

    const fields = [
      ['sso-saml-username-attr', 'uid'],
      ['sso-saml-name-attr', 'displayName'],
      ['sso-saml-email-attr', 'mail'],
      ['sso-saml-groups-attr', 'groups'],
      ['sso-saml-domain', 'example.test'],
      ['sso-saml-label', 'Corporate SAML'],
      ['sso-saml-public-url', 'https://public.example.test'],
    ] as const;

    for (const [testId, value] of fields) {
      fireEvent.change(screen.getByTestId(testId), {
        target: { value },
      });
    }

    fireEvent.change(screen.getByTestId('sso-saml-role'), {
      target: { value: 'Creator' },
    });
    fireEvent.change(screen.getByTestId('sso-saml-metadata-xml'), {
      target: { value: xml },
    });
    fireEvent.click(screen.getByTestId('sso-saml-save'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedView));

    expect(saveSsoMock).toHaveBeenCalledTimes(1);
    expect(saveSsoMock).toHaveBeenCalledWith('saml', true, {
      usernameAttribute: 'uid',
      nameAttribute: 'displayName',
      emailAttribute: 'mail',
      groupsAttribute: 'groups',
      domain: 'example.test',
      label: 'Corporate SAML',
      publicUrl: 'https://public.example.test',
      defaultRole: 'Creator',
      idpMetadataXml: xml,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);

    const toast = await screen.findByTestId('toast');
    expect(toast).toHaveTextContent('SAML settings saved');
    expect(toast).toHaveClass('srv-toast-success');
  });

  it('omits empty metadata XML and does not send existing IdP fields', async () => {
    saveSsoMock.mockResolvedValue(createView({ configured: true }));

    renderCard(
      createView({
        config: {
          idpEntityId: 'urn:idp:existing',
          idpSsoUrl: 'https://idp.example.test/existing',
          idpCertificate: 'existing-certificate',
        },
      }),
    );

    fireEvent.click(screen.getByTestId('sso-saml-save'));

    await waitFor(() => expect(saveSsoMock).toHaveBeenCalledTimes(1));
    expect(saveSsoMock).toHaveBeenCalledWith('saml', false, {
      ...EMPTY_TEXT_CONFIG,
      defaultRole: 'Viewer',
    });

    const config = saveSsoMock.mock.calls[0]?.[2];
    expect(config).not.toHaveProperty('idpMetadataXml');
    expect(config).not.toHaveProperty('idpEntityId');
    expect(config).not.toHaveProperty('idpSsoUrl');
    expect(config).not.toHaveProperty('idpCertificate');
  });

  it('does not echo parsed IdP fields when saving metadata XML', async () => {
    const xml = '<EntityDescriptor entityID="urn:idp:parsed" />';
    parseSamlMetadataMock.mockResolvedValue({
      idpEntityId: 'urn:idp:parsed',
      idpSsoUrl: 'https://idp.example.test/parsed',
      idpCertificate: 'parsed-certificate',
    });
    saveSsoMock.mockResolvedValue(createView({ configured: true }));

    renderCard();

    fireEvent.change(screen.getByTestId('sso-saml-metadata-xml'), {
      target: { value: xml },
    });
    fireEvent.click(screen.getByTestId('sso-saml-parse'));

    await waitFor(() =>
      expect(screen.getByTestId('sso-saml-entity')).toHaveValue(
        'urn:idp:parsed',
      ),
    );

    fireEvent.click(screen.getByTestId('sso-saml-save'));

    await waitFor(() => expect(saveSsoMock).toHaveBeenCalledTimes(1));
    const config = saveSsoMock.mock.calls[0]?.[2];
    expect(config).toEqual({
      ...EMPTY_TEXT_CONFIG,
      defaultRole: 'Viewer',
      idpMetadataXml: xml,
    });
    expect(config).not.toHaveProperty('idpEntityId');
    expect(config).not.toHaveProperty('idpSsoUrl');
    expect(config).not.toHaveProperty('idpCertificate');
  });

  it('shows an ApiError message in an alert after a failed save', async () => {
    saveSsoMock.mockRejectedValue(
      new ApiError(422, 'The SAML metadata is invalid'),
    );

    const { onSaved } = renderCard();
    fireEvent.click(screen.getByTestId('sso-saml-save'));

    const alert = await screen.findByTestId('sso-saml-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('The SAML metadata is invalid');
    expect(screen.getByRole('alert')).toBe(alert);
    expect(screen.getByTestId('sso-saml-save')).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('disables Save and prevents duplicate submissions while saving', () => {
    saveSsoMock.mockImplementation(
      () => new Promise<SsoView>(() => {}),
    );

    renderCard();

    const saveButton = screen.getByTestId('sso-saml-save');
    fireEvent.click(saveButton);

    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveTextContent('Saving…');
    expect(saveSsoMock).toHaveBeenCalledTimes(1);

    const form = saveButton.closest('form');
    expect(form).not.toBeNull();
    if (form !== null) {
      fireEvent.submit(form);
    }

    expect(saveSsoMock).toHaveBeenCalledTimes(1);
  });
});
