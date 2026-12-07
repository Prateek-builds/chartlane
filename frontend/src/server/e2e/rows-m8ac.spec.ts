// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// SV-21: the server viewer's mark commands (Keep Only, Exclude, Group Members, View Data) on a worksheet view and on a dashboard's sheets.
test('server viewer: mark commands on a view and on a dashboard', async ({ page }) => {
  test.setTimeout(240000);
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const stamp = Date.now();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8ac ${stamp}` });
  const name = `M8ac WB ${stamp}`;
  const wb = await api(page, 'POST', '/workbooks/publish', { name, projectId: project.id, content: { ...sample, name } });

  await page.goto(`/server#/workbooks/${wb.id}/v/Sales%20by%20Region`);
  let frame = page.frameLocator('[data-testid=view-frame]');
  const bars = () => frame.locator('[data-testid=vega-view] svg .mark-rect.role-mark path');
  await expect.poll(() => bars().count(), { timeout: 30000 }).toBeGreaterThan(2);
  const total = await bars().count();

  // click a bar: the command bar appears (viewer: no Create Set)
  await bars().first().click();
  await expect(frame.getByTestId('mark-commands')).toBeVisible();
  for (const label of ['Keep Only', 'Exclude', 'Group Members', 'View Data', 'Clear']) {
    await expect(frame.getByTestId('mark-commands').getByText(label, { exact: true })).toBeVisible();
  }
  await expect(frame.getByTestId('mark-commands').getByText('Create Set')).toHaveCount(0);
  await page.screenshot({ path: 'src/server/e2e/shots/m8ac-view-commands.png' });

  // View Data lists the underlying rows
  await frame.getByTestId('mark-commands').getByText('View Data', { exact: true }).click();
  await expect(frame.getByTestId('mark-data-table')).toBeVisible({ timeout: 20000 });
  expect(await frame.locator('[data-testid=mark-data-table] tbody tr').count()).toBeGreaterThan(0);
  await frame.getByTestId('mark-data-close').click();

  // Exclude removes that bar
  await bars().first().click();
  await frame.getByTestId('mark-commands').getByText('Exclude', { exact: true }).click();
  await expect.poll(() => bars().count()).toBe(total - 1);

  // Keep Only keeps just the clicked bar (after a reload: the filters of a viewer are not saved)
  await page.reload();
  frame = page.frameLocator('[data-testid=view-frame]');
  await expect.poll(() => bars().count(), { timeout: 30000 }).toBe(total);
  await bars().first().click();
  await frame.getByTestId('mark-commands').getByText('Keep Only', { exact: true }).click();
  await expect.poll(() => bars().count()).toBe(1);

  // the same on a dashboard: Keep Only filters the sheet that was clicked
  await page.goto(`/server#/workbooks/${wb.id}/v/Overview`);
  await page.reload();
  frame = page.frameLocator('[data-testid=view-frame]');
  const dashBars = frame.locator('[data-testid=vega-view] svg .mark-rect.role-mark path');
  await expect.poll(() => dashBars.count(), { timeout: 30000 }).toBeGreaterThan(2);
  const before = await dashBars.count();
  await dashBars.first().click();
  await expect(frame.getByTestId('mark-commands')).toBeVisible();
  await page.screenshot({ path: 'src/server/e2e/shots/m8ac-dashboard-commands.png' });
  await frame.getByTestId('mark-commands').getByText('Exclude', { exact: true }).click();
  await expect.poll(() => dashBars.count()).toBeLessThan(before);

  // Escape / click elsewhere closes the bar
  await dashBars.first().click();
  await expect(frame.getByTestId('mark-commands')).toBeVisible();
  await frame.getByTestId('mark-commands').getByText('Clear', { exact: true }).click();
  await expect(frame.getByTestId('mark-commands')).toHaveCount(0);
});
