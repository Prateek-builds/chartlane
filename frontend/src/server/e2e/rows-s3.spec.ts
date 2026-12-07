// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';

const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };
const SHOTS = 'src/server/e2e/shots';

async function api(page, method, path, body) {
  const r = await page.request.fetch('/api/server' + path, { method, headers: H, data: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.status(), method + ' ' + path + ' ' + (await r.text())).toBeLessThan(300);
  return r.json();
}

test('row S3: nested and locked projects', async ({ page, browser }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const ts = Date.now();
  const finName = `Fin-${ts}`;
  const erinName = `erin-${ts}`;
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  await page.goto('/server#/explore');
  await page.getByTestId('new-project').click();
  await page.getByTestId('new-project-name').fill(finName);
  await page.getByTestId('new-project-submit').click();
  await expect(page.getByTestId('project-tree')).toContainText(finName);
  const fin = (await api(page, 'GET', '/projects')).find((p) => p.name === finName);
  await page.getByTestId(`tree-node-${fin.id}`).click();
  await expect(page.getByTestId(`tree-node-${fin.id}`)).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('new-project').click();
  await page.getByTestId('new-project-name').fill('EMEA');
  await page.getByTestId('new-project-submit').click();
  await expect(page.getByTestId('toast')).toContainText('Project "EMEA" created.');
  const emea = (await api(page, 'GET', '/projects')).find((p) => p.name === 'EMEA' && p.parentId === fin.id);
  expect(emea).toBeTruthy();

  const group = await api(page, 'POST', '/groups', { name: `analysts-${ts}` });
  const erin = await api(page, 'POST', '/users', {
    username: erinName, displayName: `Erin ${ts}`, password: 'pass-1234', siteRole: 'Viewer',
  });
  await api(page, 'PUT', `/groups/${group.id}/members`, { userIds: [erin.id] });

  await page.getByTestId(`tree-node-${fin.id}`).click();
  const permission = page.locator('[data-testid="action-permissions"], [data-testid^="project-permissions"], [data-testid="project-action-permissions"]');
  if (!(await permission.first().isVisible())) {
    await page.locator('[data-testid="actions-menu"], [data-testid^="project-actions"]').first().click();
  }
  await permission.first().click();
  await expect(page.getByTestId('permissions-dialog')).toBeVisible();
  await expect(page.getByTestId('content-permissions-select')).toBeVisible();
  await page.getByTestId('content-permissions-select').selectOption('locked_to_project');
  const lockSaved = page.waitForResponse((r) => r.url().endsWith(`/api/server/projects/${fin.id}`) && r.request().method() !== 'GET');
  await page.getByTestId('content-permissions-save').click();
  expect((await lockSaved).status()).toBeLessThan(300);
  await page.screenshot({ path: SHOTS + '/rows-s3.png' });
  await page.keyboard.press('Escape');

  await api(page, 'PUT', `/projects/${fin.id}/default-permissions/workbooks`, {
    rules: [{ granteeType: 'group', granteeId: group.id, capabilities: { Read: 'allow' } }],
  });
  const wbName = `Board-${ts}`;
  const content = {
    chartlane: '0.1', name: wbName, datasources: [{ id: 'ds_sample_sales', name: 'Sample Sales' }], calcs: [], parameters: [],
    sheets: { Sales: { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'bar' } } },
    dashboards: { Overview: { size: { mode: 'automatic' }, zones: [], actions: [] } }, order: ['Sales', 'Overview'],
  };
  const wb = await api(page, 'POST', '/workbooks/publish', {
    name: wbName, projectId: emea.id, content,
  });

  const ctx = await browser.newContext({ baseURL: 'http://localhost:8770' });
  const signin = await ctx.request.post('/api/server/auth/signin', {
    headers: H, data: JSON.stringify({ username: erinName, password: 'pass-1234' }),
  });
  expect(signin.status(), await signin.text()).toBeLessThan(300);
  const got = await ctx.request.get(`/api/server/workbooks/${wb.id}`, { headers: H });
  expect(got.status(), await got.text()).toBe(200);
  const denied = await ctx.request.put(`/api/server/workbooks/${wb.id}/permissions`, {
    headers: H, data: JSON.stringify({ rules: [] }),
  });
  expect([403, 409], await denied.text()).toContain(denied.status());
  await ctx.close();
});
