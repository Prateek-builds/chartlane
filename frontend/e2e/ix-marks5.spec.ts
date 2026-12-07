// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-marks-5: the Label popup checkbox labels the marks like the toolbar button', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const texts = () => page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').count()
  await expect.poll(texts).toBe(0)
  await page.getByTestId('slot-label').click()
  await page.getByTestId('slot-popup-label').getByLabel('Show mark labels').check()
  await expect.poll(texts).toBeGreaterThan(0)
  await page.getByTestId('slot-popup-label').getByLabel('Show mark labels').uncheck()
  await expect.poll(texts).toBe(0)
})
