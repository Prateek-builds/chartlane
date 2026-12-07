// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('SM-41: choosing a Chart Picker tile is one undoable step', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('tb-showme').click()
  await page.locator('.showme-panel').getByText('Pie chart').first().click()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-arc').count(), { timeout: 10000 }).toBeGreaterThan(0)
  await expect(page.getByTestId('tb-undo')).toBeEnabled()
  await page.getByTestId('tb-undo').click()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-arc').count(), { timeout: 10000 }).toBe(0)
  await expect(page.getByTestId('shelf-rows').getByTestId('pill').first()).toBeVisible()
})
