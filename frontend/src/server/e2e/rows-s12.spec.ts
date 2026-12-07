// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('S12 move, change owner and delete a workbook through the UI', async ({ page }) => {
  // Playwright loads this spec as ESM, while helpers.ts uses the CJS __dirname global.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });

  const suffix = Date.now();
  const workbookName = `WB ${suffix}`;
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const projectA = await api(page, 'POST', '/projects', { name: `A ${suffix}` });
  const projectB = await api(page, 'POST', '/projects', { name: `B ${suffix}` });
  const pat = await api(page, 'POST', '/users', {
    username: `pat${suffix}`,
    displayName: `Pat ${suffix}`,
    password: 'pat-pass-1',
    siteRole: 'ExplorerCanPublish',
  });
  const wb = await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: projectA.id,
    content: { ...sample, name: workbookName },
    tags: [],
  });

  await page.goto(`/server#/workbooks/${wb.id}`);
  await expect(page.getByTestId('workbook-title')).toHaveText(workbookName);
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-move').click();
  await expect(page.getByTestId('move-dialog')).toBeVisible();
  await page.getByTestId(`move-project-${projectB.id}`).check();
  await page.getByTestId('move-submit').click();
  await expect(page.getByTestId('move-dialog')).toHaveCount(0);
  const moved = await api(page, 'GET', `/workbooks/${wb.id}`);
  expect(moved.projectId).toBe(projectB.id);

  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-owner').click();
  await expect(page.getByTestId('owner-dialog')).toBeVisible();
  await page.getByTestId('owner-select').selectOption(String(pat.id));
  await page.getByTestId('owner-save').click();
  await expect(page.getByTestId('owner-dialog')).toHaveCount(0);
  const owned = await api(page, 'GET', `/workbooks/${wb.id}`);
  expect(owned.ownerId).toBe(pat.id);
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s12.png' });

  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-delete').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByTestId('workbook-title')).toHaveCount(0);
  const gone = await page.request.fetch(`/api/server/workbooks/${wb.id}`, {
    method: 'GET',
    headers: { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' },
  });
  expect(gone.status()).toBe(404);
});
