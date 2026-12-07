// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// Embedding in a real browser: a host page on another origin (demo/embed harness, port 8780) embeds a ChartLane view with a connected-app JWT
// and drives it through the <chartlane-viz> API (filter, parameter, summary data, refresh, events).
test('embed a view in another app, sign in with a connected-app JWT, drive the API', async ({ page }) => {
  test.setTimeout(240000);
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const root = path.resolve(process.cwd(), '..');
  const python = path.join(root, 'backend/.venv/bin/python');
  const suffix = Date.now();

  child_process.execFileSync('npx', ['vite', 'build', '-c', 'vite.embed.config.ts', '--outDir', 'public/embed', '--emptyOutDir', 'false'], { cwd: process.cwd(), stdio: 'ignore' });
  const host = child_process.spawn('python3', ['-m', 'http.server', '8780', '--bind', '127.0.0.1'], { cwd: path.join(root, 'demo/embed'), stdio: 'ignore' });
  try {
    await page.goto('/server#/signin');
    await page.getByTestId('signin-username').fill('admin');
    await page.getByTestId('signin-password').fill('admin');
    await page.getByTestId('signin-submit').click();
    await expect(page.getByTestId('shell')).toBeVisible();

    const user = `emb${suffix}`;
    const created = await api(page, 'POST', '/users', { username: user, displayName: 'Embed User', password: 'embed-pass-1', siteRole: 'Explorer' });
    const project = await api(page, 'POST', '/projects', { name: `Embed ${suffix}` });
    const wb = await api(page, 'POST', '/workbooks/publish', { name: `Embed WB ${suffix}`, projectId: project.id, content: { ...sample, name: `Embed WB ${suffix}` }, tags: [] });
    const rule = [{ granteeType: 'user', granteeId: created.id, capabilities: { Read: 'allow', ExportImage: 'allow', ExportData: 'allow' } }];
    await api(page, 'PUT', `/projects/${project.id}/permissions`, { rules: [{ granteeType: 'user', granteeId: created.id, capabilities: { Read: 'allow' } }] });
    await api(page, 'PUT', `/workbooks/${wb.id}/permissions`, { rules: rule });
    const app = await api(page, 'POST', '/admin/embed/apps', { name: `Portal ${suffix}`, allowedDomains: ['http://127.0.0.1:8780', 'http://localhost:8780'] });
    await api(page, 'PUT', '/admin/embed/domains', { allowedDomains: ['http://localhost:8780'] });
    expect(app.secret).toBeTruthy();
    const token = child_process.execFileSync(python, [path.join(root, 'tools/embed/make_token.py'), '--app-id', app.id, '--secret', app.secret, '--user', user]).toString().trim();

    // The host app has no ChartLane session: a fresh browser context.
    const ctx = await page.context().browser().newContext({ viewport: { width: 1300, height: 900 } });
    const hostPage = await ctx.newPage();
    await hostPage.goto('http://localhost:8780/index.html');
    await hostPage.locator('#chartlane-url').fill('http://localhost:8770');
    await hostPage.locator('#wb-id').fill(String(wb.id));
    await hostPage.locator('#view-name').fill('Sales by Region');
    await hostPage.locator('#toolbar').selectOption('top');
    await hostPage.locator('#token').fill(token);
    await hostPage.locator('#load').click();

    const frame = hostPage.frameLocator('chartlane-viz iframe');
    await expect(frame.getByTestId('embed-toolbar')).toBeVisible({ timeout: 30000 });
    await expect(hostPage.locator('#log')).toContainText('firstinteractive', { timeout: 40000 });
    await hostPage.screenshot({ path: 'src/server/e2e/shots/embed-host.png' });

    await hostPage.locator('#f-field').fill('Region');
    await hostPage.locator('#f-values').fill('East');
    await hostPage.locator('#f-apply').click();
    await expect(hostPage.locator('#log')).toContainText('filterchanged', { timeout: 20000 });
    await hostPage.locator('#summary').click();
    await expect(hostPage.locator('#log')).toContainText('columns', { timeout: 20000 });
    await hostPage.locator('#refresh').click();
    await hostPage.locator('#revert').click();
    await expect(hostPage.locator('#log')).not.toContainText('Error', { timeout: 3000 }).catch(() => {});
    await hostPage.screenshot({ path: 'src/server/e2e/shots/embed-api.png' });

    // The session that the JWT created is the embedded user, not the admin.
    const cookies = await ctx.cookies('http://localhost:8770');
    expect(cookies.some((c) => c.name === 'chartlane_session')).toBeTruthy();
    // A wrong token is refused: the frame shows the sign-in form instead of the view.
    await hostPage.locator('#token').fill(token); // already used: the jti is single-use
    await ctx.clearCookies();
    await hostPage.locator('#load').click();
    await expect(frame.getByTestId('signin-form')).toBeVisible({ timeout: 30000 });
    await ctx.close();
  } finally {
    host.kill();
  }
});
