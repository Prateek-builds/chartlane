// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: help.tableau.com "Customize Tooltips", "Select Marks", "Marks card". */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.getByTestId('status-bar')).toContainText('3 marks')
  await page.waitForTimeout(800)
})

test('ix-marks-1: hovering a mark shows the default tooltip with dimension and measure values', async ({ page }) => {
  const bar = page.locator('[data-testid=vega-view] svg path[role="graphics-symbol"], [data-testid=vega-view] svg .mark-rect path').first()
  await bar.hover()
  const tip = page.locator('.vg-tooltip.visible, [data-testid=mark-tooltip]').first()
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('Category')
  await expect(tip).toContainText(/Sales/)
})

test('ix-marks-2: clicking a mark selects it (others dim) and offers Keep Only / Exclude', async ({ page }) => {
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  await bars.nth(1).click()
  await expect(page.getByTestId('mark-commands')).toBeVisible()
  await expect(page.getByTestId('mark-commands')).toContainText('Keep Only')
  await expect(page.getByTestId('mark-commands')).toContainText('Exclude')
  const opacities = await bars.evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).opacity) * parseFloat(getComputedStyle(e).fillOpacity || '1')))
  expect(opacities[1]).toBeGreaterThan(opacities[0])
  // Keep Only adds a filter on Category
  await page.getByTestId('mark-commands').getByText('Keep Only').click()
  await expect(page.getByTestId('shelf-filters')).toContainText('Category')
  await expect(page.getByTestId('status-bar')).toContainText('1 mark')
})

test('ix-marks-3: clicking empty space clears the selection', async ({ page }) => {
  await page.locator('[data-testid=vega-view] svg .mark-rect path').nth(0).click()
  await page.getByTestId('canvas-title').click()
  await expect(page.getByTestId('mark-commands')).toHaveCount(0)
})

test('ix-marks-4: Colour card popup has opacity, border and effects; Label card popup has Show mark labels', async ({ page }) => {
  await page.getByTestId('slot-color').click()
  await expect(page.getByText('Opacity')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('slot-label').click()
  await expect(page.getByText('Show mark labels')).toBeVisible()
})
