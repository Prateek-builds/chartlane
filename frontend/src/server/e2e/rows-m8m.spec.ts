// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// Retail gap 7: the view page frame fills the window and a fixed-size dashboard is scaled to fit it (no inner scrolling).
test('view page frame fills the window and scales a fixed-size dashboard', async ({ page }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const suffix = Date.now();
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8m ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8m Dash ${suffix}`, projectId: project.id, content: { ...sample, name: `M8m Dash ${suffix}`, dashboards: { Overview: { ...sample.dashboards.Overview, size: { mode: 'fixed', w: 1200, h: 900 } } } }, tags: [] });
  await page.goto(`/server#/workbooks/${wb.id}/v/Overview`);
  const frame = page.getByTestId('view-frame');
  await expect(frame).toBeVisible();
  const inner = page.frameLocator('[data-testid=view-frame]');
  const scaler = inner.locator('.dash-scaler');
  await expect(scaler).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);
  const f = await frame.boundingBox();
  const s = await scaler.boundingBox();
  const win = page.viewportSize();
  console.log('MEASURE', JSON.stringify({ frame: f, scaler: s, win }));
  await page.screenshot({ path: 'src/server/e2e/shots/m8m-view-frame.png' });
  expect(f.height).toBeGreaterThan(win.height * 0.7);          // the frame uses the window, not a ~380 px box
  expect(s.height).toBeLessThanOrEqual(f.height + 1);          // the dashboard is shown whole
  expect(s.width).toBeLessThanOrEqual(f.width + 1);
  expect(s.height).toBeGreaterThan(f.height * 0.6);            // ... and large, not shrunk to a corner
  const scrolls = await inner.locator('html').evaluate((el) => el.scrollHeight > el.clientHeight + 2);
  expect(scrolls).toBe(false);
});

// Retail gap: the Explore card shows a real picture of the DASHBOARD (not the first sheet, not the placeholder).
test('the workbook thumbnail is a real picture of its dashboard', async ({ page }) => {
  test.setTimeout(600000);
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, runWorker, sample } = await import('./helpers');
  const suffix = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8m thumbs ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8m Thumb ${suffix}`, projectId: project.id, content: { ...sample, name: `M8m Thumb ${suffix}` }, tags: [] });
  runWorker(10);
  const r = await page.request.get(`/api/server/workbooks/${wb.id}/thumbnail`);
  expect(r.headers()['content-type']).toContain('image/png');
  const png = await r.body();
  expect(png.length).toBeGreaterThan(5000);
  fs.writeFileSync('src/server/e2e/shots/m8m-thumbnail.png', png);
});
