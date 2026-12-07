// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'

test('build views, crosstab, filter and dashboard', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()

  // 1. bar chart: dimension on Rows, measure on Columns
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.getByTestId('vega-view')).toBeVisible()
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/1-bar-chart.png' })

  // 2. new sheet: Measure Names / Measure Values crosstab with colour
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-:Measure Names').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-:Measure Values').dragTo(page.getByTestId('slot-label'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('slot-color'))
  await page.getByTestId('mark-type').selectOption({ label: 'Text' }).catch(async () => {
    await page.getByTestId('mark-type').click()
    await page.getByText('Text', { exact: true }).first().click()
  })
  await expect(page.getByTestId('crosstab')).toBeVisible()
  await expect(page.getByTestId('xt-cell').first()).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/2-crosstab.png' })

  // 3. filter: drag Region to Filters card
  await page.getByTestId('field-Segment').dragTo(page.getByTestId('shelf-filters'))
  await expect(page.getByTestId('filter-card')).toBeVisible()
  await page.getByTestId('filter-card').getByText('Consumer').first().click()
  await page.screenshot({ path: 'e2e/shots/3-filter.png' })

  // 4. dashboard with the two sheets
  await page.getByTestId('tab-new-dashboard').click()
  await expect(page.getByTestId('dashboard')).toBeVisible()
  const surface = page.getByTestId('dashboard-surface').or(page.getByTestId('dashboard')).first()
  await page.getByTestId('dash-sheet-Sheet 1').dragTo(surface)
  await page.getByTestId('dash-sheet-Sheet 2').dragTo(surface, { targetPosition: { x: 900, y: 300 } })
  await expect(page.locator('[data-testid^=dash-zone-]').filter({ has: page.locator('[data-testid=canvas]') })).toHaveCount(2, { timeout: 10000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'e2e/shots/4-dashboard.png' })
  expect(errors).toEqual([])
})
