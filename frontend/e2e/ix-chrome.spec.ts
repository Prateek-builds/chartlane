// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: toolbar, Chart Picker (24 chart types), Analytics pane. */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
})

test('ix-toolbar-1: toolbar has Show Mark Labels, Highlight, Clear Sheet, Duplicate Sheet, Presentation Mode, Fix Axis', async ({ page }) => {
  for (const name of ['Show mark labels', 'Highlight', 'Clear sheet', 'Duplicate sheet', 'Presentation mode', 'Fix axes'])
    await expect(page.getByRole('button', { name: new RegExp(name, 'i') }), name).toBeVisible()
})

test('ix-toolbar-2: Show Mark Labels puts a value on every bar', async ({ page }) => {
  await page.getByRole('button', { name: /show mark labels/i }).click()
  await page.waitForTimeout(1000)
  const labels = await page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').allTextContents()   // role-mark: axis labels are mark-text too
  expect(labels.length).toBe(3)
})

test('ix-showme-1: Chart Picker lists the 24 Tableau chart types', async ({ page }) => {
  await page.getByTestId('tb-showme').click()
  const panel = page.locator('.showme-panel')
  for (const t of ['Text table', 'Heat map', 'Highlight table', 'Symbol map', 'Filled map', 'Pie chart', 'Horizontal bars', 'Stacked bars',
    'Side-by-side bars', 'Treemap', 'Circle views', 'Side-by-side circles', 'Continuous lines', 'Discrete lines', 'Dual lines',
    'Area charts (continuous)', 'Area charts (discrete)', 'Dual combination', 'Scatter plots', 'Histogram', 'Box-and-whisker plots',
    'Gantt chart', 'Bullet graphs', 'Packed bubbles'])
    await expect(panel, t).toContainText(t)
})

test('ix-showme-2: with Category and Sales on the view the recommended tile is marked', async ({ page }) => {
  await page.getByTestId('tb-showme').click()
  await expect(page.locator('.showme-panel [aria-current=true], .showme-panel .is-recommended')).toHaveCount(1)
})

test('ix-analytics-1: Analytics pane has Reference Line, Totals and Cluster; a dropped Average Line is labelled "Average: <value>" inside the plot', async ({ page }) => {
  await page.getByTestId('dp-tab-analytics').click()
  const pane = page.getByTestId('analytics-pane')
  for (const t of ['Reference Line', 'Totals', 'Cluster']) await expect(pane, t).toContainText(t)
  await page.getByTestId('an-item-average').dragTo(page.getByTestId('vega-view'))
  await page.waitForTimeout(1200)
  const texts = await page.locator('[data-testid=vega-view] svg text').allTextContents()
  expect(texts.some((t) => /^Average: [\d,.]+/.test(t))).toBe(true)
  const svg = await page.locator('[data-testid=vega-view] svg').first().boundingBox()
  const label = await page.locator('[data-testid=vega-view] svg text', { hasText: /Average:/ }).first().boundingBox()
  expect(label!.x + label!.width).toBeLessThanOrEqual(svg!.x + svg!.width + 1)
})
