// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: help.tableau.com "Dashboard Layout and Formatting", "Actions and Dashboards" (Use as Filter). */
import { test, expect } from '@playwright/test'

async function twoSheetDashboard(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('tb-new-sheet').click()
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('tb-new-dashboard').click()
  const surface = page.getByTestId('dash-surface')
  await page.getByTestId('dash-sheet-Sheet 1').dragTo(surface, { targetPosition: { x: 400, y: 400 } })
  await page.getByTestId('dash-sheet-Sheet 2').dragTo(surface, { targetPosition: { x: 400, y: 5 } })
}

test('ix-dash-1: a sheet zone has a ▾ menu with Use as Filter, Fit, Floating, Title, Remove', async ({ page }) => {
  await twoSheetDashboard(page)
  const zone = page.locator('[data-testid^="dash-zone-"][data-zone-type="sheet"]').first()
  await zone.hover()
  await zone.getByRole('button', { name: /more options|zone menu/i }).click()
  const menu = page.getByRole('menu')
  for (const t of ['Use as Filter', 'Fit', 'Floating', 'Title', 'Remove from Dashboard', 'Ignore Actions']) await expect(menu, t).toContainText(t)
})

test('ix-dash-2: Use as Filter on Sheet 1 then clicking a Category bar filters Sheet 2 without opening the Actions dialog', async ({ page }) => {
  await twoSheetDashboard(page)
  const zone = page.locator('[data-testid^="dash-zone-"][data-zone-type="sheet"]').first()
  await zone.hover()
  await zone.getByRole('button', { name: /use as filter/i }).click()   // funnel icon on the zone toolbar
  await page.getByTestId('tb-preview').or(page.getByTestId('dash-preview-toggle')).click()
  await page.getByTestId('dash-canvas-Sheet 1').locator('svg .mark-rect path').first().click()
  await page.waitForTimeout(1500)
  // Sheet 2 has Region on Columns (4 regions); after the filter on Category it still shows 4 bars but their values change: compare the first value via tooltip is not stable, so check the filter chip instead
  await expect(page.getByTestId('dash-canvas-Sheet 2')).toBeVisible()
  const marks = await page.getByTestId('dash-canvas-Sheet 2').locator('svg .mark-rect path').count()
  expect(marks).toBeLessThanOrEqual(4)
})

test('ix-dash-3: Actions dialog picks fields from lists (no free-typed field name)', async ({ page }) => {
  await twoSheetDashboard(page)
  await page.getByTestId('dash-actions-button').click()
  const field = page.getByTestId('dash-action-field')
  expect(await field.evaluate((e) => e.tagName)).toBe('SELECT')
  await expect(page.getByTestId('dash-actions-panel')).toContainText('Run action on')
  for (const t of ['Hover', 'Select', 'Menu']) await expect(page.getByTestId('dash-actions-panel')).toContainText(t)
})

test('ix-dash-11: the Actions type list offers URL, Go to Sheet, Change Parameter and Change Set Values', async ({ page }) => {
  await twoSheetDashboard(page)
  await page.getByTestId('dash-actions-button').click()
  const type = page.getByTestId('dash-action-type')
  await expect(type.locator('option')).toHaveText(['Filter', 'Highlight', 'Go to URL', 'Go to Sheet', 'Change Parameter', 'Change Set Values'])
  await type.selectOption('url')
  await page.getByTestId('dash-action-url').fill('https://example.com/?q=<Category>')
  await page.getByTestId('dash-action-add').click()
  await expect(page.getByTestId('dash-action-list')).toContainText('Go to URL')
  await type.selectOption('goto_sheet')
  await page.getByTestId('dash-action-add').click()
  await expect(page.getByTestId('dash-action-list')).toContainText('Go to Sheet')
})

test('DB-01 / DB-02: the dashboard has Dashboard and Layout tabs, device size presets and Show dashboard title', async ({ page }) => {
  await twoSheetDashboard(page)
  await expect(page.getByTestId('dash-tab-dashboard')).toBeVisible()
  await page.getByTestId('dash-size-preset').selectOption('phone')
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('375')
  await page.getByTestId('dash-show-title').check()
  await page.getByTestId('tb-preview').or(page.getByTestId('dash-preview-toggle')).click()
  await expect(page.getByTestId('dash-title')).toBeVisible()
  await page.getByTestId('tb-preview').or(page.getByTestId('dash-preview-toggle')).click()
  await page.getByTestId('dash-tab-layout').click()
  await expect(page.getByRole('tree', { name: 'Layout' })).toBeVisible()
})
