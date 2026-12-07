// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('SM-22: the histogram makes a bin field and counts records per bin', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').click()
  await page.getByTestId('tb-showme').click()
  await page.locator('.showme-panel').getByText('Histogram').first().click()
  await expect(page.getByTestId('shelf-columns').getByTestId('pill').first()).toContainText('Sales (bin)', { timeout: 15000 })
  await expect(page.getByTestId('shelf-rows').getByTestId('pill').first()).toContainText('COUNT(Sales)')
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count(), { timeout: 15000 }).toBeGreaterThan(3)
  const rects = await page.locator('[data-testid=vega-view] svg .mark-rect path').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right] }).sort((a, b) => a[0]! - b[0]!))
  for (let i = 1; i < rects.length; i++) expect(rects[i]![0]! - rects[i - 1]![1]!).toBeLessThan(4)
})
