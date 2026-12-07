// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-08 / DS-12 on the built-in Sample Sales (real backend), the screen the review tool uses: a source with no connection of its own.
 * New Custom SQL then runs on the source's own table (no kind / URL), with Preview Results; Pivot is in the Data Source page's
 * grid header menu after Cmd/Ctrl-clicking several columns. */
import { test, expect } from '@playwright/test'
import { signIn } from './real-helpers'

test('ds08: New Custom SQL on Sample Sales asks for no connection, previews, and adds the query as a data source', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page)
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByLabel('Add', { exact: true }).click()
  await page.getByText('New Custom SQL…').click()
  const dialog = page.getByRole('dialog', { name: 'New Custom SQL' })
  await expect(dialog.getByTestId('cs-current-connection')).toContainText('Sample Sales')
  await expect(dialog.getByTestId('cs-url')).toHaveCount(0)
  await expect(dialog.getByTestId('cs-kind')).toHaveCount(0)
  await expect(dialog.getByTestId('cs-preview')).toBeVisible()
  await expect(dialog.getByTestId('cs-sql')).toHaveValue(/^SELECT \* FROM /)        // starts from the source's own table
  const relation = (await dialog.getByTestId('cs-sql').inputValue()).replace('SELECT * FROM ', '')
  await dialog.getByTestId('cs-sql').fill(`select Region, sum(Sales) as total from ${relation} group by Region`)
  await dialog.getByTestId('cs-preview').click()
  await expect(dialog.getByTestId('cs-preview-grid')).toContainText('total')
  await expect(dialog.getByTestId('cs-preview-grid')).toContainText('West')
  await dialog.getByTestId('cs-submit').click()
  await expect(page.getByTestId('field-total')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('field-Region')).toBeVisible()
  await expect(page.getByTestId('field-Customer Name')).toHaveCount(0)              // the query's columns only
  expect(errors).toEqual([])
})

test('ds12: Cmd-click two columns on the Data Source page and Pivot them into names and values', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page)
  await page.getByTestId('tab-datasource').click()
  const grid = page.getByTestId('ds-grid')
  await expect(grid.getByTestId('dg-header-Sales')).toBeVisible({ timeout: 15000 })
  await grid.getByTestId('dg-header-Quantity').click({ modifiers: ['Meta'] })
  await grid.getByTestId('dg-header-Sales').click({ modifiers: ['Meta'] })
  await grid.getByTestId('dg-header-Sales').click({ button: 'right' })
  await expect(page.getByTestId('dg-pivot')).toBeEnabled()
  await page.getByTestId('dg-pivot').click()

  await expect(page.getByTestId('ds-name')).toContainText('Sample Sales (Pivot)', { timeout: 20000 })
  await expect(grid.getByTestId('dg-header-Pivot Field Names')).toBeVisible({ timeout: 15000 })
  await expect(grid.getByTestId('dg-header-Pivot Field Values')).toBeVisible()
  await expect(grid.getByTestId('dg-header-Sales')).toHaveCount(0)
  await expect(grid).toContainText('Quantity')
  await page.getByTestId('ds-go-worksheet').click()
  await expect(page.getByTestId('field-Pivot Field Names')).toBeVisible({ timeout: 15000 })
  expect(errors).toEqual([])
})
