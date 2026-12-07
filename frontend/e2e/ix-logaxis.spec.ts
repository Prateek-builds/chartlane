// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('FM-12: a log axis keeps the bars of a bar chart', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count()).toBe(3)
  const labels = page.locator('[data-testid=vega-view] svg g.role-axis[aria-label*="X-axis"] .role-axis-label text').first()
  await labels.dblclick({ force: true })
  await page.getByTestId('ax-scale').selectOption('log')
  await page.getByRole('dialog').getByRole('button', { name: /apply|ok|save/i }).click()
  await page.waitForTimeout(1500)
  const widths = await page.locator('[data-testid=vega-view] svg .mark-rect path').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  expect(widths.length).toBe(3)
  for (const w of widths) expect(w).toBeGreaterThan(5)
})
