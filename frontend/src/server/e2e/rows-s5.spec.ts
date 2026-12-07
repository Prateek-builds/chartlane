// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const SHOTS = 'src/server/e2e/shots';
const E2E_DIR = path.resolve(process.cwd(), 'src/server/e2e');
const samplePath = path.resolve(E2E_DIR, '../../../../demo/workbooks/sample.json');

test('row S5 publishes the sample workbook by upload', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });

  // The shared helper uses __dirname; provide it before loading the helper as ESM.
  globalThis.__dirname = E2E_DIR;
  const { api, sample } = await import('./helpers');

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', {
    name: `S5 Upload ${Date.now()}`,
  });

  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('project-tree')).toContainText(project.name);
  await page.getByTestId(`tree-node-${project.id}`).click();
  await expect(page.getByTestId('upload-workbook')).toBeVisible();
  await page.getByTestId('upload-workbook').click();

  await page.setInputFiles('[data-testid="import-file"]', samplePath);

  // File selection starts a preview; wait for it to finish before committing.
  const submit = page.getByRole('button', { name: 'Import', exact: true });
  await expect(submit).toBeEnabled({ timeout: 20000 });
  await submit.click();
  await expect(page.locator('.srv-import-saved')).toBeVisible({ timeout: 20000 });

  const listed = await api(page, 'GET', `/workbooks?projectId=${project.id}`);
  const workbook =
    listed.items.find((item) => item.name === sample.name) ?? listed.items[0];
  expect(workbook, `sample workbook listed in project ${project.id}`).toBeTruthy();

  const content = await api(page, 'GET', `/workbooks/${workbook.id}/content`);
  expect(Object.keys(content.sheets).sort()).toEqual(
    Object.keys(sample.sheets).sort(),
  );

  await page.screenshot({ path: `${SHOTS}/rows-s5.png` });
});
