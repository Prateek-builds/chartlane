// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as path from 'path';

// ix-server-3: a signed-out user who opens a deep link returns to it after signing in.
test('sign-in returns to the requested deep link', async ({ page, context }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  const suffix = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8s ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8s WB ${suffix}`, projectId: project.id, content: { ...sample, name: `M8s WB ${suffix}` }, tags: [] });

  for (const target of [`#/workbooks/${wb.id}/v/Sales%20by%20Region`, `#/workbooks/${wb.id}`]) {
    await api(page, 'POST', '/auth/signout');
    await context.clearCookies();
    await page.goto('/server#/explore');
    await page.goto('about:blank');
    await page.goto('/server' + target);                       // a fresh load of the deep link while signed out
    await expect(page.getByTestId('signin-form')).toBeVisible();
    await page.getByTestId('signin-username').fill('admin');
    await page.getByTestId('signin-password').fill('admin');
    await page.getByTestId('signin-submit').click();
    await expect(page.getByTestId('shell')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(target);
  }
});

test('a deep link pasted into the open sign-in page is also returned to after sign-in', async ({ page, context }) => {
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  const suffix = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8s2 ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: `M8s2 WB ${suffix}`, projectId: project.id, content: { ...sample, name: `M8s2 WB ${suffix}` }, tags: [] });
  await api(page, 'POST', '/auth/signout');
  await context.clearCookies();
  await page.goto('about:blank');
  await page.goto('/server#/signin');
  await expect(page.getByTestId('signin-form')).toBeVisible();
  const target = `#/workbooks/${wb.id}/v/Sales%20by%20Region`;
  await page.evaluate((hash) => { window.location.hash = hash; }, target);     // same document: only the hash changes
  await expect(page.getByTestId('signin-form')).toBeVisible();
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(target);
});
