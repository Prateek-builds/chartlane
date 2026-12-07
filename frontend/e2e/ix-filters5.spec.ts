// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-filters-5: a measure filter opens with MIN and MAX; Exclude removes the ticked members', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-filters'))
  await expect(page.getByLabel('Minimum', { exact: true })).not.toHaveValue('', { timeout: 15000 })
  await expect(page.getByLabel('Maximum', { exact: true })).not.toHaveValue('')
  await page.getByRole('button', { name: 'Cancel' }).click()
  // Category: tick Furniture only, Exclude: Furniture is removed, the others stay.
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-filters'))
  await page.getByRole('button', { name: 'None' }).click()
  await page.getByTestId('filter-value-Furniture').check()
  await page.getByLabel('Exclude').check()
  await page.getByTestId('filter-ok').click()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count(), { timeout: 15000 }).toBe(2)
})

test('FL-11: a filter on the SUM(Sales) pill opens with the range of the aggregate at the view level', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('shelf-columns').getByTestId('pill').first().click({ button: 'right' })
  await page.getByTestId('pill-menu-filter').click()
  await expect.poll(async () => Number(await page.getByLabel('Minimum', { exact: true }).inputValue()), { timeout: 15000 }).toBeGreaterThan(1000000)
  expect(Number(await page.getByLabel('Maximum', { exact: true }).inputValue())).toBeGreaterThan(30000000)
})
