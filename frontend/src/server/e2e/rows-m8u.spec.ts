// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// ix-server-4: the Actions menu is one vertical dropdown; the Permissions dialog shows every capability column at 1024 px.
test('actions menu is a vertical dropdown and the permissions dialog fits 1024 px', async ({ page }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const suffix = Date.now();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8u ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8u WB ${suffix}`, projectId: project.id, content: { ...sample, name: `M8u WB ${suffix}` }, tags: [] });
  const group = await api(page, 'POST', '/groups', { name: `M8u group ${suffix}` });
  await page.goto(`/server#/workbooks/${wb.id}`);

  await page.getByTestId('actions-menu').click();
  const items = page.locator('.srv-item-actions-menu [role=menuitem]');
  await expect(items.first()).toBeVisible();
  const boxes = [];
  for (let i = 0; i < (await items.count()); i++) boxes.push(await items.nth(i).boundingBox());
  expect(boxes.length).toBeGreaterThanOrEqual(5);
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].y);                      // one column: each item below the previous
    expect(Math.abs(boxes[i].x - boxes[0].x)).toBeLessThan(2);
  }
  const last = await page.getByTestId('action-delete').boundingBox();
  expect(last.y).toBeGreaterThanOrEqual(Math.max(...boxes.map((b) => b.y)));  // Delete last
  await page.screenshot({ path: 'src/server/e2e/shots/m8u-actions.png' });

  await page.getByTestId('action-permissions').click();
  await expect(page.getByTestId('permissions-dialog')).toBeVisible();
  // every capability column can be reached (the matrix scrolls); the last heading scrolls into view inside the dialog
  const headings = page.locator('.srv-permission-capability-heading');
  await expect(headings.first()).toBeVisible();
  const count = await headings.count();
  expect(count).toBeGreaterThan(8);
  await headings.nth(count - 1).scrollIntoViewIfNeeded();
  const dialog = await page.getByTestId('permissions-dialog').boundingBox();
  const lastHeading = await headings.nth(count - 1).boundingBox();
  expect(lastHeading.x + lastHeading.width).toBeLessThanOrEqual(dialog.x + dialog.width + 1);

  // add a group (search-select), give it the Explore template, save: it persists
  await page.getByTestId('perm-add-grantee').fill(`M8u group ${suffix}`);
  await page.getByRole('button', { name: `M8u group ${suffix}` }).click();
  const row = `perm-row-group-${group.id}`;
  await expect(page.getByTestId(row)).toBeVisible();
  // the Template picker sits in the grantee cell: inside the dialog's visible area without scrolling the matrix
  await page.locator('.srv-permission-matrix').evaluate((el) => { el.scrollLeft = 0; });
  const picker = await page.getByTestId(`perm-template-group-${group.id}`).boundingBox();
  const box = await page.getByTestId('permissions-dialog').boundingBox();
  expect(picker.x).toBeGreaterThanOrEqual(box.x);
  expect(picker.x + picker.width).toBeLessThanOrEqual(box.x + box.width);
  expect(picker.y + picker.height).toBeLessThanOrEqual(box.y + box.height);
  await page.getByTestId(`perm-template-group-${group.id}`).selectOption('explore');
  await expect(page.getByTestId(`perm-cell-group-${group.id}-Read`)).toHaveAttribute('aria-label', /allow/);
  await page.screenshot({ path: 'src/server/e2e/shots/m8u-permissions.png' });
  await page.getByTestId('perm-save').click();
  await expect(page.getByTestId('permissions-dialog')).toHaveCount(0);
  const saved = await api(page, 'GET', `/workbooks/${wb.id}/permissions`);
  const rule = saved.rules.find((r) => r.granteeType === 'group' && r.granteeId === group.id);
  expect(rule.capabilities.Read).toBe('allow');
  expect(rule.capabilities.WebAuthoring).toBe('allow');
  expect(rule.capabilities.Delete).toBeUndefined();

  // reopening shows the saved rule
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-permissions').click();
  await expect(page.getByTestId(row)).toBeVisible();
});
