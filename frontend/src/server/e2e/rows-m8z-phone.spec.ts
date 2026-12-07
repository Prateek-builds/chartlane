// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// The server shell at 375 px: no horizontal overflow, a collapsible navigation drawer.
test('server shell is usable at 375 px', async ({ page }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const stamp = Date.now();
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8z phone ${stamp}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8z WB ${stamp}`, projectId: project.id, content: { ...sample, name: `M8z WB ${stamp}` }, tags: [] });

  const noOverflow = async (label) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `horizontal overflow on ${label}`).toBeLessThanOrEqual(1);
  };

  await page.goto('/server#/explore');
  await expect(page.getByTestId('nav-toggle')).toBeVisible();
  await noOverflow('explore');
  // the navigation is hidden until the menu button opens it
  const nav = page.locator('#srv-shell-nav');
  await expect(nav).toHaveAttribute('data-open', 'false');
  expect((await nav.boundingBox()).x + (await nav.boundingBox()).width).toBeLessThanOrEqual(1);   // off-canvas
  await page.getByTestId('nav-toggle').click();
  await expect(nav).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('nav-favorites')).toBeVisible();
  await page.screenshot({ path: 'src/server/e2e/shots/m8z-phone-drawer.png' });
  await page.getByTestId('nav-favorites').click();                       // choosing a page closes the drawer
  await expect(nav).toHaveAttribute('data-open', 'false');
  await expect(page).toHaveURL(/#\/favorites/);
  await page.getByTestId('nav-toggle').click();
  await page.getByTestId('nav-scrim').click({ position: { x: 340, y: 300 } });         // the scrim closes it too
  await expect(nav).toHaveAttribute('data-open', 'false');

  for (const hash of ['#/favorites', '#/recents', '#/subscriptions', `#/workbooks/${wb.id}`, `#/workbooks/${wb.id}/v/Sales%20by%20Region`]) {
    await page.goto('/server' + hash);
    await page.reload();
    await expect(page.getByTestId('shell')).toBeVisible();
    await noOverflow(hash);
  }
  await page.screenshot({ path: 'src/server/e2e/shots/m8z-phone-view.png' });
});

// A real phone (and the browser's mobile emulation) lays the page out at the layout viewport: without a viewport meta tag that is
// 980 px wide and none of the phone CSS applies.
test('the server page asks phones for their real width (viewport meta tag)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(375);
  expect(await page.evaluate(() => window.matchMedia('(max-width:640px)').matches)).toBe(true);
  await expect(page.getByTestId('nav-toggle')).toBeVisible();                       // the drawer button shows on a phone
  await expect(page.locator('#srv-shell-nav')).toHaveAttribute('data-open', 'false');
  await context.close();
  // the editor keeps its desktop layout on phones
  const editor = await browser.newContext({ viewport: { width: 375, height: 740 }, isMobile: true });
  const editorPage = await editor.newPage();
  await editorPage.goto('/');
  expect(await editorPage.evaluate(() => document.querySelector('meta[name=viewport]'))).toBeNull();
  await editor.close();
});
