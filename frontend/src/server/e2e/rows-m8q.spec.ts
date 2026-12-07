// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// ix-server-2: custom views on the view page (layout, delete confirmation, default view, View menu).
test('custom views: no overlap, delete asks first, default applies on open, View menu', async ({ page }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const suffix = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8q ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8q WB ${suffix}`, projectId: project.id, content: { ...sample, name: `M8q WB ${suffix}` }, tags: [] });
  const view = 'Sales by Region';
  const mk = (name, extra = {}) => api(page, 'POST', `/workbooks/${wb.id}/custom-views`, { name, viewName: view, state: { filters: [{ field: 'Region', values: ['East'], exclude: false }] }, shared: false, ...extra });
  await mk('East only', { isDefault: true });
  const other = await mk('Spare');

  // the default custom view applies its filters when the view opens
  await page.goto(`/server#/workbooks/${wb.id}/v/${encodeURIComponent(view)}`);
  await expect(page.getByTestId('vt-customviews')).toContainText('View: East only', { timeout: 20000 });
  await expect(page.getByTestId('view-frame')).toHaveAttribute('src', /filters=/);

  // the View menu: Original, each custom view, Save Current View..., Manage
  await page.getByTestId('vt-customviews').click();
  await expect(page.getByTestId('vt-cv-original')).toBeVisible();
  await expect(page.getByTestId('vt-cv-save')).toBeVisible();
  await page.getByTestId('vt-cv-original').click();
  await expect(page.getByTestId('vt-customviews')).toContainText('View: Original');
  await page.getByTestId('vt-customviews').click();
  await page.getByTestId('vt-cv-manage').click();
  await expect(page.getByTestId('custom-views')).toBeVisible();

  // Make it visible to others / Make it my default and Save do not overlap
  const boxes = await Promise.all([
    page.locator('label[for="srv-custom-view-shared"]').boundingBox(),
    page.locator('label[for="srv-custom-view-default"]').boundingBox(),
    page.getByTestId('custom-view-save').boundingBox(),
  ]);
  const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(hit(boxes[0], boxes[2])).toBe(false);
  expect(hit(boxes[1], boxes[2])).toBe(false);
  expect(hit(boxes[0], boxes[1])).toBe(false);
  expect(boxes[0].width).toBeGreaterThan(120);                 // the labels are not squeezed into a narrow column (text wrapped letter by letter)
  expect(boxes[0].height).toBeLessThan(30);
  expect(boxes[1].width).toBeGreaterThan(100);
  await page.screenshot({ path: 'src/server/e2e/shots/m8q-custom-views.png' });

  // delete asks first
  await page.getByTestId(`custom-view-delete-${other.id}`).click();
  await expect(page.getByText('Delete custom view?')).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  expect((await api(page, 'GET', `/workbooks/${wb.id}/custom-views`)).map((v) => v.name)).toContain('Spare');
  await page.getByTestId(`custom-view-delete-${other.id}`).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId(`custom-view-${other.id}`)).toHaveCount(0);
  expect((await api(page, 'GET', `/workbooks/${wb.id}/custom-views`)).map((v) => v.name)).not.toContain('Spare');
});
