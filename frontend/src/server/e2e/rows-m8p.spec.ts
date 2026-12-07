// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// ix-server-1: Share dialog, toolbar at 1024 px, Download > Tableau Workbook, comments pane layout.
test('view toolbar at 1024 px, Share dialog, Tableau Workbook download, comments layout', async ({ page }) => {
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
  const project = await api(page, 'POST', '/projects', { name: `M8p ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8p WB ${suffix}`, projectId: project.id, content: { ...sample, name: `M8p WB ${suffix}` }, tags: [] });
  await page.goto(`/server#/workbooks/${wb.id}/v/Sales%20by%20Region`);
  await expect(page.getByTestId('vt-share')).toBeVisible();

  const toolbar = page.locator('.srv-viewtoolbar');
  const overflow = await toolbar.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);                                   // nothing overflows at 1024 px

  await page.getByTestId('vt-download').click();
  await expect(page.getByTestId('vt-download-workbook')).toHaveText('Tableau Workbook (.twbx)');
  const download = page.waitForEvent('download');
  await page.getByTestId('vt-download-workbook').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.twbx?$/);

  await page.getByTestId('vt-share').click();
  await expect(page.getByTestId('share-dialog')).toBeVisible();
  await expect(page.getByTestId('share-link')).toHaveValue(new RegExp(`/server#/workbooks/${wb.id}/v/`));
  await page.screenshot({ path: 'src/server/e2e/shots/m8p-share.png' });
  await page.getByTestId('share-close').click();

  await page.getByTestId('vt-comments').click();
  const input = page.getByTestId('comment-input');
  await expect(input).toBeVisible();
  const label = await page.locator('label[for="srv-comment-body"]').boundingBox();
  const box = await input.boundingBox();
  expect(label.y + label.height).toBeLessThanOrEqual(box.y + 1);               // label sits above the textarea
  await page.screenshot({ path: 'src/server/e2e/shots/m8p-toolbar-comments.png' });
});
