// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('row s9 custom views preserve filter state', async ({ page }) => {
  // helpers.ts expects a CommonJS directory global even when loaded as ESM.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const stamp = Date.now();
  const workbookName = `S9 workbook ${stamp}`;

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: `S9 project ${stamp}` });
  const content = JSON.parse(JSON.stringify(sample));
  content.name = workbookName;
  const wb = await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: project.id,
    content,
  });
  const current = await api(page, 'GET', `/workbooks/${wb.id}/content`);
  current.sheets['Sales by Region'].filters = [
    {
      field: { field: 'Region', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null },
      kind: 'categorical',
      context: false,
      values: [],
      exclude: false,
      show: true,
    },
  ];
  await api(page, 'PUT', `/workbooks/${wb.id}/content`, { content: current });

  await page.goto(`/server#/workbooks/${wb.id}`);
  await page.getByTestId('wbo-view-Sales by Region').click();
  await expect(page.getByTestId('view-tab-Sales by Region')).toBeVisible();
  await expect(
    page.frameLocator('[data-testid="view-frame"]').locator('[data-testid="render-root"]'),
  ).toHaveAttribute('data-render-ready', 'true', { timeout: 20000 });

  await page.getByTestId('vt-customviews').click();
  await expect(page.getByTestId('view-filters')).toContainText('Region');
  await page.getByTestId('view-filter-toggle-Region').click();
  const boxes = page
    .getByTestId('view-filter-Region')
    .locator('.srv-view-filter__values input[type="checkbox"]');
  await expect(boxes.first()).toBeVisible();
  const count = await boxes.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 1; i < count; i += 1) {
    await boxes.nth(i).uncheck();
  }
  await expect(boxes.first()).toBeChecked();
  await expect(page.getByTestId('view-frame')).toHaveAttribute('src', /filters=/);

  await page.getByTestId('custom-view-name').fill('One region');
  await page.getByTestId('custom-view-save').click();
  await expect(page.getByTestId('custom-views-list')).toContainText('One region');

  await page.reload();
  await expect(page.getByTestId('view-page')).toBeVisible();
  await page.getByTestId('vt-customviews').click();
  const saved = page
    .getByTestId('custom-views-list')
    .locator('li')
    .filter({ hasText: 'One region' });
  await expect(saved).toBeVisible();
  await saved.getByRole('button', { name: 'Apply', exact: true }).click();

  const frame = page.getByTestId('view-frame');
  await expect(frame).toHaveAttribute('src', /filters=/);
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s9.png' });
  await page.getByTestId('vt-revert').click();
  await expect(frame).not.toHaveAttribute('src', /filters=/);
});
