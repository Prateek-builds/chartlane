// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: help.tableau.com "Filter Data from Your Views" (dropping a field on Filters opens the Filter dialog). */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.getByTestId('status-bar')).toContainText('3 marks')
})

test('ix-filters-1: dropping a dimension on Filters opens the Filter dialog and never blanks the view', async ({ page }) => {
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-filters'))
  // Tableau: the Filter dialog (General / Wildcard / Condition / Top) opens straight away
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('General')
  await expect(dialog).toContainText('Condition')
  await expect(dialog).toContainText('Top')
  // found: with the dialog skipped the view went to 0 marks while the card showed every member ticked
  await expect(page.getByTestId('status-bar')).toContainText('3 marks')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByTestId('status-bar')).toContainText('3 marks')
  await page.waitForTimeout(800)
  expect(await page.locator('[data-testid=vega-view] svg rect, [data-testid=vega-view] svg path').count()).toBeGreaterThan(2)
})

test('ix-filters-1b: dropping on Filters does not show a quick-filter card until Show Filter is chosen', async ({ page }) => {
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-filters'))
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click()
  await expect(page.getByTestId('filter-card')).toHaveCount(0)
  await page.getByTestId('shelf-filters').getByTestId('pill').click({ button: 'right' })
  await page.getByTestId('pill-menu').getByText('Show Filter').click()
  await expect(page.getByTestId('filter-card')).toBeVisible()
})

test('ix-filters-2: the Filters shelf pill menu is the filter menu, not the field menu', async ({ page }) => {
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-filters'))
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click()
  await page.getByTestId('shelf-filters').getByTestId('pill').click({ button: 'right' })
  const menu = page.getByTestId('pill-menu')
  for (const t of ['Filter…', 'Show Filter', 'Add to Context', 'Apply to Worksheets', 'Remove']) await expect(menu).toContainText(t)
  for (const t of ['Discrete', 'Continuous', 'Quick Table Calculation']) await expect(menu).not.toContainText(t)
})

test('ix-filters-3: quick-filter card menu items do not overlap', async ({ page }) => {
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-filters'))
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click()
  await page.getByTestId('shelf-filters').getByTestId('pill').click({ button: 'right' })
  await page.getByTestId('pill-menu').getByText('Show Filter').click()
  await page.getByTestId('filter-card').getByRole('button').last().click()   // the card's ▾ menu
  const rects = await page.locator('[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox], [role=menu] [role=menuitemradio]')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ t: r.top, b: r.bottom })))
  expect(rects.length).toBeGreaterThan(10)
  for (let i = 1; i < rects.length; i++) expect(rects[i].t, `item ${i} overlaps the previous one`).toBeGreaterThanOrEqual(rects[i - 1].b - 1)
})
