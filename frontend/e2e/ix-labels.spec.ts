// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-marks-7: colliding labels are hidden unless overlap is allowed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Customer Name').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('tb-mark-labels').click()
  const visible = () => page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').evaluateAll((els) => els.filter((e) => (e as SVGElement).style.display !== 'none').length)
  const total = () => page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').count()
  await expect.poll(total, { timeout: 20000 }).toBeGreaterThan(20)
  await expect.poll(async () => (await visible()) < (await total())).toBe(true)
  await page.getByTestId('slot-label').click()
  await page.getByTestId('slot-popup-label').getByLabel('Allow labels to overlap other marks').check()
  await expect.poll(async () => (await visible()) === (await total())).toBe(true)
})
