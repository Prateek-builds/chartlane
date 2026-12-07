// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// SSO in a real browser: the admin configures SAML (metadata paste) and OpenID Connect (discovery) on the "Single sign-on" page,
// signs out, and signs in again through the OIDC button against a fake provider (backend/tests/server/sso_fakes.py).
test('single sign-on: admin settings page and OpenID Connect sign-in', async ({ page, context }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const backend = path.resolve(process.cwd(), '../backend');
  const python = path.join(backend, '.venv/bin/python');
  const suffix = Date.now();
  const user = `ann.sso${suffix}`;
  const metadata = child_process.execFileSync(python, ['-c', 'from tests.server.sso_fakes import FakeSamlIdP; print(FakeSamlIdP().metadata_xml())'], { cwd: backend }).toString();
  const idp = child_process.spawn(python, ['-m', 'tests.server.sso_fakes', '8772', JSON.stringify({ preferred_username: user, name: 'Ann SSO', email: `${user}@example.org`, groups: ['bi-finance', 'bi-all'] })], { cwd: backend, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch('http://127.0.0.1:8772/.well-known/openid-configuration')).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }

    await page.goto('/server#/signin');
    await page.getByTestId('signin-username').fill('admin');
    await page.getByTestId('signin-password').fill('admin');
    await page.getByTestId('signin-submit').click();
    await expect(page.getByTestId('shell')).toBeVisible();

    await page.goto('/server#/admin/sso');
    await expect(page.getByTestId('sso-page')).toBeVisible();

    // SAML: paste the IdP metadata, read it, map the attributes, enable.
    const saml = page.getByTestId('sso-saml');
    await saml.getByTestId('sso-saml-metadata-xml').fill(metadata);
    await saml.getByTestId('sso-saml-parse').click();
    await expect(saml.getByTestId('sso-saml-sso-url')).toHaveValue('https://idp.example.org/sso');
    await saml.getByTestId('sso-saml-username-attr').fill('uid');
    await saml.getByTestId('sso-saml-groups-attr').fill('groups');
    await saml.getByTestId('sso-saml-public-url').fill('http://localhost:8770');
    await saml.getByTestId('sso-saml-enabled').check();
    await saml.getByTestId('sso-saml-save').click();
    await expect(page.getByText('SAML settings saved')).toBeVisible();
    await expect(saml.getByTestId('sso-saml-acs')).toHaveValue('http://localhost:8770/api/server/auth/sso/saml/acs');

    // OpenID Connect: discovery, client, enable.
    const oidc = page.getByTestId('sso-oidc');
    await oidc.getByTestId('sso-oidc-discovery').fill('http://127.0.0.1:8772/.well-known/openid-configuration');
    await oidc.getByTestId('sso-oidc-discover').click();
    await expect(oidc.getByTestId('sso-oidc-issuer')).toContainText('http://127.0.0.1:8772');
    await oidc.getByTestId('sso-oidc-client-id').fill('chartlane-client');
    await oidc.getByTestId('sso-oidc-client-secret').fill('s3cret-client-secret');
    await oidc.getByTestId('sso-oidc-public-url').fill('http://localhost:8770');
    await oidc.getByTestId('sso-oidc-label').fill('Corporate login');
    await oidc.getByTestId('sso-oidc-role').selectOption('Explorer');
    await oidc.getByTestId('sso-oidc-enabled').check();
    await oidc.getByTestId('sso-oidc-save').click();
    await expect(page.getByText('OpenID Connect settings saved')).toBeVisible();
    await page.screenshot({ path: 'src/server/e2e/shots/sso-admin.png', fullPage: true });
    const stored = await api(page, 'GET', '/admin/sso');
    expect(stored.oidc.enabled && stored.oidc.config.hasClientSecret && stored.saml.enabled).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain('s3cret-client-secret');

    // Sign out; the sign-in page now offers both buttons.
    await api(page, 'POST', '/auth/signout');
    await context.clearCookies();
    await page.goto('/server#/signin');
    await expect(page.getByTestId('signin-sso-saml')).toBeVisible();
    await expect(page.getByTestId('signin-sso-oidc')).toContainText('Corporate login');
    await page.screenshot({ path: 'src/server/e2e/shots/sso-signin.png' });

    // Sign in through the provider: authorize -> code -> callback -> session cookie -> the shell.
    await page.getByTestId('signin-sso-oidc').click();
    await expect(page.getByTestId('shell')).toBeVisible({ timeout: 20000 });
    const me = await api(page, 'GET', '/auth/me');
    expect(me.user.username).toBe(user);
    expect(me.user.displayName).toBe('Ann SSO');
    expect(me.siteRole).toBe('Explorer');
    expect(me.groups).toEqual(expect.arrayContaining(['bi-finance', 'bi-all']));
    await page.screenshot({ path: 'src/server/e2e/shots/sso-signed-in.png' });

    // A failed sign-in lands on the sign-in page with a readable message.
    await api(page, 'POST', '/auth/signout');
    await context.clearCookies();
    await page.goto('/server#/signin?sso_error=bad_response');
    await page.reload();
    await expect(page.getByTestId('signin-sso-error')).toContainText('could not be verified');
  } finally {
    idp.kill();
  }
});
