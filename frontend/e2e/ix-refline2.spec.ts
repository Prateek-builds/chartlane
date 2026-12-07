// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
// ix-refline-2 guard: an Average line follows the filters (pill filter dialog and the on-sheet card).
test('ix-refline-2: the reference line recalculates when a filter changes', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-item-average').dragTo(page.getByTestId('canvas-body'))
  const label = async () => (await page.locator('[data-testid=vega-view] svg text').allTextContents()).find((t) => t.startsWith('Average')) ?? ''
  await expect.poll(label).toContain('20,075,306')
  await page.getByTestId('dp-tab-data').click()
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-filters'))
  await page.getByTestId('filter-value-Furniture').uncheck()
  await page.getByTestId('filter-ok').click()
  await expect.poll(label).toContain('21,921,632')
})

test('ix-refline-2b: the recalculated line appears beside the full one when marks are selected', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-item-refline').dragTo(page.getByTestId('canvas-body'))
  await page.getByTestId('rl-recalc').check()
  await page.getByTestId('rl-save').click()
  const labels = async () => (await page.locator('[data-testid=vega-view] svg text').allTextContents()).filter((t) => /average/i.test(t))
  await expect.poll(async () => (await labels()).some((t) => t.startsWith('Selection'))).toBe(false)
  await page.locator('[data-testid=vega-view] svg .mark-rect path').first().click()
  await expect.poll(async () => (await labels()).some((t) => t.startsWith('Selection average'))).toBe(true)
})
