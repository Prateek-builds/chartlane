// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
// Tooltips show formatted dates (never epoch milliseconds). Needs the real engine (workbook "sample").
test('ix-dates-6: hovering a line chart over dates shows a formatted date in the tooltip', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Order Date')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Order Date').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const view = page.locator('[data-testid=vega-view] svg')
  await expect(view).toBeVisible()
  const marks = page.locator('[data-testid=vega-view] svg .mark-symbol path, [data-testid=vega-view] svg .mark-line path, [data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => marks.count()).toBeGreaterThan(0)
  const box = (await marks.first().boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const tip = page.locator('#vg-tooltip-element, .vg-tooltip').first()
  await expect(tip).toBeVisible({ timeout: 5000 })
  const text = await tip.innerText()
  expect(text).not.toMatch(/\d{12,}/)
})
