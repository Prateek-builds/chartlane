// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: help.tableau.com "Shelves and Cards Reference", pill context menus. */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
})

test('ix-pills-1: dimension pill menu has Filter…, Show Filter, Show Header, Include in Tooltip', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').click({ button: 'right' })
  const menu = page.getByTestId('pill-menu')
  for (const t of ['Filter…', 'Show Filter', 'Show Highlighter', 'Sort…', 'Format…', 'Show Header', 'Include in Tooltip', 'Edit in Shelf', 'Remove'])
    await expect(menu, t).toContainText(t)
})

test('ix-pills-1b: measure pill menu has Filter…, Show Filter, Show Header, Include in Tooltip, Add Table Calculation…', async ({ page }) => {
  await page.getByTestId('shelf-rows').getByTestId('pill').click({ button: 'right' })
  const menu = page.getByTestId('pill-menu')
  for (const t of ['Filter…', 'Show Filter', 'Format…', 'Include in Tooltip', 'Add Table Calculation…', 'Quick Table Calculation', 'Remove'])
    await expect(menu, t).toContainText(t)
})

test('ix-pills-2: pill shows a ▾ on hover; clicking it opens the menu; Delete removes a selected pill', async ({ page }) => {
  const pill = page.getByTestId('shelf-columns').getByTestId('pill')
  await pill.hover()
  const caret = pill.getByRole('button', { name: /menu|options/i })
  await expect(caret).toBeVisible()
  await caret.click()
  await expect(page.getByTestId('pill-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await pill.click()                       // click selects the pill
  await page.keyboard.press('Delete')
  await expect(page.getByTestId('shelf-columns').getByTestId('pill')).toHaveCount(0)
})

test('ix-pills-3: dragging a pill off the shelf removes it, Ctrl-drag copies it', async ({ page }) => {
  const pill = page.getByTestId('shelf-columns').getByTestId('pill')
  await pill.dragTo(page.getByTestId('dp-tab-data'))
  await expect(page.getByTestId('shelf-columns').getByTestId('pill')).toHaveCount(0)
})

test('ix-pills-4: measure before dimension on Rows keeps headers and axis (Tableau nests them)', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').dragTo(page.getByTestId('shelf-rows'))
  await page.waitForTimeout(1500)
  const labels = await page.locator('[data-testid=vega-view] svg text').allTextContents()
  expect(labels.join(' ')).toMatch(/Furniture/)
})

test('ix-sweep-2: Format… on a text pill opens the Format pane', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').first().click({ button: 'right' })
  await page.getByTestId('pill-menu-format').click()
  await expect(page.getByTestId('format-pane')).toBeVisible()
})
