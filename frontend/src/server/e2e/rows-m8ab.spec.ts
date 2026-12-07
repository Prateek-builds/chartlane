// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';

// ix-server-7: a restarting server or a busy database must not sign anybody out.
async function signIn(page) {
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
}

test('reloading while the API is restarting waits instead of showing the sign-in page', async ({ page }) => {
  await signIn(page);
  let failing = 3;
  await page.route('**/api/server/auth/me', async (route) => {
    if (failing > 0) {
      failing -= 1;
      // what the dev proxy answers while the API process is down
      await route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' });
      return;
    }
    await route.continue();
  });
  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByText('The ChartLane server is not reachable')).toBeVisible();
  expect(page.url()).not.toContain('signin');
  await expect(page.getByTestId('shell')).toBeVisible({ timeout: 20000 });
  expect(page.url()).toContain('#/explore');
  expect(failing).toBe(0);
});

test('a 503 from a busy database mid-session keeps the user signed in', async ({ page }) => {
  await signIn(page);
  let busy = true;
  await page.route((url) => url.pathname === '/api/server/workbooks', async (route) => {
    if (busy) {
      busy = false;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'The server database is busy or starting up; try again in a moment.' }) });
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expect.poll(() => busy).toBe(false);
  await page.waitForTimeout(1000);
  expect(page.url()).not.toContain('signin');
  await expect(page.getByTestId('shell')).toBeVisible();
  // the same cookie still opens the page afterwards
  await page.reload();
  await expect(page.getByTestId('shell')).toBeVisible();
  expect(page.url()).not.toContain('signin');
});

test('a really invalid session still lands on the sign-in page', async ({ page, context }) => {
  await signIn(page);
  await context.clearCookies();
  await context.addCookies([{ name: 'chartlane_session', value: 'garbage', url: 'http://localhost:8770' }]);
  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('signin-submit')).toBeVisible({ timeout: 15000 });
});
