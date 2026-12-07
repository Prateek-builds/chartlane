// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('the signed-out banner goes away when auth/me answers 200 after a focus', async ({ page }) => {
  let authed = false
  await page.route('**/api/datasources**', (r) => (authed ? r.continue() : r.fulfill({ status: 401, body: '{"detail":"Not signed in"}' })))
  await page.route('**/api/server/auth/me', (r) => r.fulfill({ status: authed ? 200 : 401, contentType: 'application/json', body: authed ? '{"user":{"id":1}}' : '{"detail":"Not signed in"}' }))
  await page.goto('/')
  await expect(page.getByTestId('signin-banner')).toBeVisible()
  authed = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByTestId('signin-banner')).toHaveCount(0, { timeout: 5000 })
})
