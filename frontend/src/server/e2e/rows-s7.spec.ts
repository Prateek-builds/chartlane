// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('S7 certify a data source and find it with the certified filter', async ({ page }) => {
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  // helpers.ts expects __dirname; provide it before evaluating the ESM module.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api } = await import('./helpers');

  const suffix = Date.now();
  const projectName = `S7 Certification ${suffix}`;
  const datasourceName = `S7 Certified Facts ${suffix}`;
  const note = `Reviewed and approved ${suffix}`;

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: projectName });
  const datasource = await api(page, 'POST', '/datasources/publish', {
    name: datasourceName,
    projectId: project.id,
    content: { name: datasourceName },
    connectionType: 'duckdb',
  });

  await page.goto(`/server#/datasources/${datasource.id}`);
  await expect(page.getByTestId('datasource-title')).toHaveText(datasourceName);
  const noteInput = page.getByTestId('certification-note-input');
  const hasNoteInput = (await noteInput.count()) > 0;
  if (hasNoteInput) await noteInput.fill(note);
  await page.getByTestId('certify-toggle').click();
  await expect(page.locator('.srv-datasource-certified-badge')).toHaveText('Certified');
  if (hasNoteInput) {
    await expect(page.getByTestId('certification-note')).toHaveText(note);
  }

  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('project-tree')).toContainText(projectName);
  await page.getByTestId(`tree-node-${project.id}`).click();
  await page.getByText('Data sources', { exact: true }).first().click();
  await page.getByTestId('filter-certified').check();
  await expect(page.getByTestId('filter-certified')).toBeChecked();

  const card = page
    .locator('.srv-content-card, .srv-content-row')
    .filter({ hasText: datasourceName });
  await expect(card).toBeVisible();
  await expect(card.locator('.srv-certified-badge')).toHaveText('Certified');
  await expect(page.getByTestId('content-grid')).toContainText(datasourceName);
  await page.screenshot({
    path: 'src/server/e2e/shots/rows-s7.png',
    fullPage: true,
  });
});
