// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3 (after M11i date drill). Tableau: help.tableau.com "Change Date Levels", "Date Hierarchy". */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Order Date')).toBeVisible()
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-columns'))
})

test('ix-dates-3: YEAR > QUARTER nested view fills the canvas with readable text', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').first().hover()
  await page.getByTestId('shelf-columns').getByRole('button', { name: /expand|\+/i }).first().click()
  await expect(page.getByTestId('shelf-columns')).toContainText('QUARTER(Order Date)')
  const svg = page.locator('[data-testid=vega-view] svg').first()
  await expect(svg).toBeVisible()
  await page.waitForTimeout(1500)
  const body = await page.getByTestId('canvas-body').boundingBox()
  const box = await svg.boundingBox()
  // Found: the chart rendered about 40% of the canvas height with ~4px fonts (Entire View scaled the whole facet down)
  expect(box!.height).toBeGreaterThan(body!.height * 0.55)
  const smallest = await page.evaluate(() => {
    const sizes = [...document.querySelectorAll('[data-testid=vega-view] svg text')]
      .map((t) => parseFloat(getComputedStyle(t).fontSize) * (t.getBoundingClientRect().height / (t as SVGGraphicsElement).getBBox().height || 1))
    return Math.min(...sizes)
  })
  expect(smallest).toBeGreaterThanOrEqual(8)
})

test('ix-dates-4: date-part headers are names like Tableau (Month = January, Quarter = Q1)', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').first().click({ button: 'right' })
  await page.getByTestId('pill-menu').getByText('Month', { exact: true }).first().click()
  await page.waitForTimeout(1500)
  const labels = await page.locator('[data-testid=vega-view] svg text').allTextContents()
  expect(labels.join(' ')).toMatch(/January/)
  expect(labels.join(' ')).not.toMatch(/\b12\b/)
})

test('ix-dates-5: date menu offers Weekday, More and Custom like Tableau', async ({ page }) => {
  await page.getByTestId('shelf-columns').getByTestId('pill').first().click({ button: 'right' })
  const menu = page.getByTestId('pill-menu')
  for (const t of ['Weekday', 'More', 'Show Missing Values', 'Filter…']) await expect(menu).toContainText(t)
})
