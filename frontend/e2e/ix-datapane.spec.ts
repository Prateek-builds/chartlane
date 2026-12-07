// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Runs against the dev servers (vite :8750 + backend :8751, data source "Sample Sales").
 * Found on main 4a294c3 with the built-in browser; Tableau behaviour from help.tableau.com "Build Views / Dimensions and Measures". */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
})

test('ix-datapane-1: double-click a field adds it to the view like Tableau', async ({ page }) => {
  // measure on an empty sheet -> SUM(Sales) on Rows (one bar)
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
  await expect(page.getByTestId('shelf-rows')).toContainText('SUM(Sales)')
  // then a dimension -> Columns (bars per category)
  await page.getByTestId('field-Category').dblclick()
  await expect(page.getByTestId('shelf-columns')).toContainText('Category')
  // then a date -> discrete YEAR on Columns
  await page.getByTestId('field-Order Date').dblclick()
  await expect(page.getByTestId('shelf-columns')).toContainText('YEAR(Order Date)')
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
})

test('ix-datapane-1b: double-click on an empty sheet with a dimension puts it on Rows', async ({ page }) => {
  await page.getByTestId('field-Category').dblclick()
  await expect(page.getByTestId('shelf-rows')).toContainText('Category')
})

test('ix-datapane-2: field right-click menu has the Tableau items', async ({ page }) => {
  await page.getByTestId('field-Category').click({ button: 'right' })
  for (const item of ['Rename…', 'Duplicate', 'Default Properties', 'Create Calculated Field…', 'Create Parameter…', 'Hide', 'Group by', 'Describe…']) {
    await expect(page.getByText(item, { exact: false }).first(), item).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await page.getByTestId('field-Sales').click({ button: 'right' })
  for (const item of ['Create Bins…', 'Convert to Dimension', 'Default Properties']) {
    await expect(page.getByText(item, { exact: false }).first(), item).toBeVisible()
  }
})

test('ix-datapane-3: Rename on a field renames it everywhere', async ({ page }) => {
  await page.getByTestId('field-Segment').click({ button: 'right' })
  await page.getByText('Rename…').click()
  await page.keyboard.type('Seg')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('field-Seg')).toBeVisible()
})
