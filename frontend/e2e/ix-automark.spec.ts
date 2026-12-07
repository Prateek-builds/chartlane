// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-marks-6b: the automatic mark is a line only when the innermost dimension is a date', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  for (const f of ['Sales', 'Order Date', 'Category']) await page.getByTestId(`field-${f}`).dblclick()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count(), { timeout: 15000 }).toBeGreaterThan(0)
  expect(await page.locator('[data-testid=vega-view] svg .mark-line path').count()).toBe(0)
  // Category before Order Date: the date is innermost, so it is a line again.
  await page.getByTestId('tb-undo').click()
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'), { targetPosition: { x: 5, y: 5 } })
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-line path').count(), { timeout: 15000 }).toBeGreaterThan(0)
})
