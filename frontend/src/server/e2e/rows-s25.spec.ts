// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('S25 saves an editor revision and saves a copy in the same project', async ({ page }) => {
  // Playwright loads this spec as ESM, while helpers.ts uses the CJS __dirname global.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });

  const ts = Date.now();
  const name = `Row S25 ${ts}`;
  const copyName = `Row S25 Copy ${ts}`;
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: `Row S25 Project ${ts}` });
  const workbook = await api(page, 'POST', '/workbooks/publish', {
    name,
    projectId: project.id,
    content: { ...sample, name },
    tags: [],
  });

  await page.goto(`/?server=${workbook.id}&view=Sales%20by%20Region`);
  await expect(page.getByTestId('workspace')).toBeVisible();
  await expect(page.getByTestId('tb-workbook-name')).toHaveValue(name);

  // Change the sheet fit through the real toolbar control.
  const fit = page.getByTestId('tb-fit');
  await expect(fit).toBeEnabled();
  await fit.selectOption((await fit.inputValue()) === 'width' ? 'standard' : 'width');
  await expect(page.getByTestId('tb-save-dot')).toBeVisible();
  await page.getByTestId('tb-save').click();
  await expect(page.getByTestId('tb-save-dot')).toHaveCount(0);

  const saved = await api(page, 'GET', `/workbooks/${workbook.id}`);
  expect(saved.currentRevision).toBe(2);
  const revisions = await api(page, 'GET', `/workbooks/${workbook.id}/revisions`);
  expect(JSON.stringify(revisions)).toContain('Saved from the editor');

  await page.getByTestId('tb-save-as').click();
  await page.getByTestId('saveas-name').fill(copyName);
  await page.getByTestId('saveas-ok').click();
  await expect(page.getByTestId('saveas-name')).toHaveCount(0);
  await expect.poll(() => {
    const id = new URL(page.url()).searchParams.get('server');
    return id && id !== String(workbook.id) ? id : '';
  }).not.toBe('');

  const copyId = new URL(page.url()).searchParams.get('server');
  const copy = await api(page, 'GET', `/workbooks/${copyId}`);
  expect(copy.id).not.toBe(workbook.id);
  expect(copy.name).toBe(copyName);
  expect(copy.projectId).toBe(project.id);

  const original = await api(page, 'GET', `/workbooks/${workbook.id}`);
  expect(original.currentRevision).toBe(2);
  expect(original.name).toBe(name);
  expect(original.projectId).toBe(project.id);
  await expect(page).toHaveURL(new RegExp(`\\?server=${copy.id}(?:&|$)`));
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s25.png' });
});
