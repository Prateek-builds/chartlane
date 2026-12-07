// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as path from 'path';

// Tableau URL options on the ordinary view URL: ?:embed=y &:toolbar=no|top &:tabs=no &:showVizHome=no &:refresh=yes
test('URL options on the view URL are honoured', async ({ page }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  const stamp = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8z embed ${stamp}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8z WB ${stamp}`, projectId: project.id, content: { ...sample, name: `M8z WB ${stamp}` }, tags: [] });
  const base = `/server#/workbooks/${wb.id}/v/Sales%20by%20Region`;
  const open = async (query) => { await page.goto('about:blank'); await page.goto(base + query); };

  await open('?:embed=y&:toolbar=no&:tabs=no&:showVizHome=no');
  await expect(page.locator('.srv-embed-page')).toBeVisible();
  await expect(page.getByTestId('shell')).toHaveCount(0);                       // no server chrome around an embedded view
  await expect(page.getByTestId('embed-toolbar')).toHaveCount(0);
  await expect(page.getByTestId('embed-tabs')).toHaveCount(0);

  await open('?:embed=y&:toolbar=top&:refresh=yes');
  await expect(page.getByTestId('embed-toolbar')).toHaveAttribute('data-position', 'top');
  await expect(page.getByTestId('embed-viz-home')).toBeVisible();               // shown unless :showVizHome=no
  await expect(page.getByTestId('embed-tabs')).toBeVisible();

  await open('?:embed=y&:toolbar=bottom&:showVizHome=no');
  await expect(page.getByTestId('embed-toolbar')).toHaveAttribute('data-position', 'bottom');
  await expect(page.getByTestId('embed-viz-home')).toHaveCount(0);

  // without :embed the page keeps the server shell; :toolbar=no and :tabs=no still apply
  await open('?:toolbar=no&:tabs=no');
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect(page.getByTestId('vt-download')).toHaveCount(0);
  await expect(page.locator('.srv-viewpage-tabs')).toHaveCount(0);
  await open('');
  await expect(page.getByTestId('vt-download')).toBeVisible();
  await expect(page.locator('.srv-viewpage-tabs')).toBeVisible();
});
