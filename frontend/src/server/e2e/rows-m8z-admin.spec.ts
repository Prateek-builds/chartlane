// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// m8z: Server Status page, tags on workbooks/views/data sources, My Account, New > Workbook.
test('status page, tags, my account and New > Workbook', async ({ page }) => {
  test.setTimeout(240000);
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const stamp = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8z ${stamp}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8z WB ${stamp}`, projectId: project.id, content: { ...sample, name: `M8z WB ${stamp}` }, tags: [] });

  // 3. Server Status
  await page.goto('/server#/admin/status');
  await expect(page.getByTestId('status-page')).toBeVisible();
  await expect(page.getByTestId('status-health-overall')).toHaveText('Healthy');
  await expect(page.getByTestId('status-jobs-queued')).toBeVisible();
  await expect(page.getByTestId('status-uptime')).toBeVisible();
  await page.screenshot({ path: 'src/server/e2e/shots/m8z-status.png', fullPage: true });
  await expect(page.getByTestId('admin-nav-status')).toBeVisible();

  // 4. Tags: workbook (Actions > Tags…), a view (per-view Tags…) and filtering views by tag
  await page.goto(`/server#/workbooks/${wb.id}`);
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-tags').click();
  await page.getByTestId('tags-input').fill('finance, Q4');
  await page.getByTestId('tags-save').click();
  await expect(page.getByTestId('wbo-tags')).toContainText('finance');
  const firstView = sample.order[0];
  await page.getByTestId(`wbo-view-tags-edit-${firstView}`).click();
  await page.getByTestId('tags-input').fill('regional');
  await page.getByTestId('tags-save').click();
  await expect(page.getByTestId(`wbo-view-tags-${firstView}`)).toContainText('regional');
  await page.getByTestId('wbo-tag-filter').selectOption('regional');
  await expect(page.locator('[data-testid^="wbo-view-row-"]')).toHaveCount(1);
  await page.getByTestId('wbo-tag-filter').selectOption('');
  expect(await page.locator('[data-testid^="wbo-view-row-"]').count()).toBeGreaterThan(1);
  // remove a tag
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-tags').click();
  await page.getByTestId('tag-remove-Q4').click();
  await page.getByTestId('tags-save').click();
  await expect(page.getByTestId('wbo-tags')).not.toContainText('Q4');
  // Explore filters by the tag
  await page.goto('/server#/explore');
  await page.getByTestId('filter-tag-finance').click();
  await expect(page.getByTestId('content-grid')).toContainText(`M8z WB ${stamp}`);
  expect((await api(page, 'GET', '/tags?type=view')).map((t) => t.tag)).toContain('regional');

  // 5. My Account
  await page.getByTestId('user-menu').click();
  await page.getByTestId('my-account').click();
  await expect(page.getByTestId('account-page')).toBeVisible();
  await page.getByTestId('account-name').fill('Admin Root');
  await page.getByTestId('account-email').fill('admin@example.org');
  await page.getByTestId('account-timezone').selectOption('Europe/London');
  await page.getByTestId('account-startpage').selectOption('favorites');
  await page.getByTestId('account-save').click();
  await expect(page.getByText('Account settings saved.')).toBeVisible();
  const profile = await api(page, 'GET', '/auth/profile');
  expect(profile.displayName).toBe('Admin Root');
  expect(profile.preferences).toMatchObject({ timeZone: 'Europe/London', startPage: 'favorites' });
  await page.screenshot({ path: 'src/server/e2e/shots/m8z-account.png' });
  // the start page applies after sign-in
  await api(page, 'POST', '/auth/signout');
  await page.goto('about:blank');
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/favorites');
  await api(page, 'PATCH', '/auth/profile', { startPage: 'explore', displayName: 'Administrator' });

  // 6. New > Workbook opens web authoring on a new workbook
  await page.goto(`/server#/explore?projectId=${project.id}`);
  await page.getByTestId('new-menu').click();
  await page.getByTestId('new-workbook').click();
  await page.getByTestId('new-workbook-name').fill(`Authored ${stamp}`);
  await page.getByTestId('new-workbook-create').click();
  await expect(page).toHaveURL(/\/\?server=\d+/, { timeout: 30000 });
  await expect(page.getByTestId('workspace')).toBeVisible({ timeout: 30000 });
  const created = (await api(page, 'GET', `/workbooks?q=Authored%20${stamp}`)).items ?? [];
  expect(created.length).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: 'src/server/e2e/shots/m8z-new-workbook.png' });
});
