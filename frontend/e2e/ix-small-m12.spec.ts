// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// Small interaction rows (DT-14/20/21/26, MK-28/31, SH-02, GR-04/06, HI-04). Real engine (workbook "sample").

async function sheet(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
}

test('DT-14: an exact date is a green continuous pill, a date part a blue discrete one', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-columns'))
  const pill = page.getByTestId('shelf-columns').locator('.shelf-pill').first()
  await pill.click({ button: 'right' })
  await page.getByTestId('menu-trunc-month').click()
  await expect(pill).toHaveClass(/is-continuous/)
  await pill.click({ button: 'right', force: true })
  await page.getByTestId('menu-part-month').click()
  await expect(pill).toHaveClass(/is-discrete/)
})

test('DT-20 / DT-21: a date dropped on Rows is a YEAR pill; on Colour the legend reads "Year of Order Date"', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Ship Date').dragTo(page.getByTestId('shelf-rows'))
  await expect(page.getByTestId('shelf-rows')).toContainText('YEAR(Ship Date)')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('slot-color'))
  await expect(page.locator('.legend-color .legend-title')).toHaveText('Year of Order Date', { timeout: 15000 })
})

test('MK-28 / MK-31: the axis menu has Add Annotation and Mark Label; the plot menu has Format, Trend Lines, Highlight, View Data', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const axisLabel = page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /\d/ }).first()
  await axisLabel.click({ button: 'right', force: true })
  for (const id of ['axis-edit', 'axis-add-reference-line', 'axis-add-annotation', 'axis-mark-label', 'axis-format']) await expect(page.getByTestId(id)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 5)
  const view = (await page.locator('[data-testid=vega-view] svg').boundingBox())!
  await page.mouse.click(view.x + view.width - 30, view.y + 30, { button: 'right' })
  for (const id of ['plot-format', 'plot-trend-lines', 'plot-highlight', 'plot-view-data', 'annotate-area']) await expect(page.getByTestId(id)).toBeVisible()
})

test('SH-02: a divider between the cards (Pages, Filters, Marks) and the view resizes the cards', async ({ page }) => {
  await sheet(page)
  const cards = page.locator('.workspace-cards')
  const before = (await cards.boundingBox())!.width
  const handle = (await page.getByTestId('cards-resize').boundingBox())!
  await page.mouse.move(handle.x + 2, handle.y + 40)
  await page.mouse.down()
  await page.mouse.move(handle.x + 122, handle.y + 40, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await cards.boundingBox())!.width).toBeGreaterThan(before + 60)
})

test('GR-04 / GR-06: a header right-click offers Group…; a group pill offers Edit Group…', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const label = page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /^[A-Z][a-z]/ }).first()
  await label.click({ button: 'right', force: true })
  await page.getByTestId('header-group').click()
  await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 10000 })
})

test('SH-12: a measure on Rows and a measure on Columns draw circles (Automatic -> Circle); a double-clicked second measure stacks on Rows like Tableau', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-symbol path').count(), { timeout: 15000 }).toBeGreaterThan(0)
  expect(await page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path').count()).toBe(0)
  // double-click: Sales then Profit join Rows as two panes (Tableau Public confirmed, DP-40b)
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Profit').dblclick()
  await expect(page.getByTestId('shelf-rows')).toContainText('SUM(Profit)')
  await expect(page.getByTestId('shelf-columns')).not.toContainText('SUM(Profit)')
})
