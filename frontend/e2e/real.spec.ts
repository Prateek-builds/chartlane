// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
// Runs against the real backend on :8751 (workbook "sample" must exist). Use MOCK=1 for the mock API.
test('open sample workbook, build bar, filter, calc, dashboard (real backend)', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  for (const tab of ['Sales by Region', 'Monthly Sales', 'Category by Segment', 'Top Customers', 'Overview']) {
    await page.getByTestId(`tab-${tab}`).click()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `e2e/shots/real-${tab.replace(/ /g, '-')}.png` })
  }
  // new sheet: bar chart by dragging
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Sub-Category').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
  // filter
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-filters'))
  await expect(page.getByTestId('filter-card')).toBeVisible()
  await page.getByTestId('filter-card').getByText('West').first().click()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: 'e2e/shots/real-bar-filter.png' })
  // calculated field
  await page.getByLabel('Add', { exact: true }).click()
  await page.getByText('Create Calculated Field…').click()
  await page.getByTestId('calc-name').fill('Margin')
  await page.getByTestId('calc-formula').fill('SUM([Profit]) / SUM([Sales])')
  await expect(page.getByTestId('calc-status')).toContainText(/valid/i, { timeout: 10000 })
  await page.getByTestId('calc-ok').click()
  await expect(page.getByTestId('field-Margin')).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/real-calc.png' })
  // dashboard with two sheets
  await page.getByTestId('tab-new-dashboard').click()
  const surface = page.getByTestId('dashboard-surface').or(page.getByTestId('dashboard')).first()
  await page.getByTestId('dash-sheet-Sales by Region').dragTo(surface)
  await page.getByTestId('dash-sheet-Monthly Sales').dragTo(surface, { targetPosition: { x: 900, y: 300 } })
  await page.waitForTimeout(2000)
  await page.screenshot({ path: 'e2e/shots/real-dashboard.png' })
  expect(errors).toEqual([])
})
