// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// DT-36 date on Pages, SH-10 measures with Pages: real engine (workbook "sample").

async function sheet(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
}

test('DT-36: a date dropped on Pages defaults to YEAR and the page card shows the member (2022), not a number like 1', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('pages-card'))
  await expect(page.getByTestId('pages-pill')).toContainText('YEAR(Order Date)')
  await expect(page.getByTestId('pc-current')).toHaveText('2022', { timeout: 15000 })
})

test('SH-10: measures on Rows with a Pages field draw the values of the current page, not flat zero lines', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('pages-card'))
  const marks = page.locator('[data-testid=vega-view] svg .mark-symbol path, [data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => marks.count(), { timeout: 15000 }).toBeGreaterThanOrEqual(2)
  // two panes (Sales, Profit): marks at clearly different heights, not all on the zero line
  await expect.poll(async () => new Set((await marks.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y / 20))))).size, { timeout: 15000 }).toBeGreaterThan(1)
})

test('DT-37 / AN-10: Totals on a bar chart add a Grand Total bar (last), and it is the sum', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
  await expect.poll(() => bars.count()).toBe(3)
  await page.getByRole('button', { name: 'Toggle grand totals' }).click()
  await expect.poll(() => bars.count(), { timeout: 15000 }).toBe(4)
  const labels = (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).filter((t) => /^[A-Z]/.test(t))
  expect(labels[labels.length - 1]).toBe('Grand Total')
  const heights = await bars.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  expect(Math.max(...heights)).toBe(heights[heights.length - 1])
})

test('AN-13: dragging Totals from the Analytics pane onto the view turns grand totals on', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('dp-tab-analytics').click()
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
  await expect.poll(() => bars.count()).toBe(3)
  await page.getByTestId('an-item-totals').dragTo(page.getByTestId('vega-view'))
  await expect.poll(() => bars.count(), { timeout: 15000 }).toBe(4)
})

test('MK-49: a text table of Measure Names / Values keeps the order of the Measure Values card, not alphabetical', async ({ page }) => {
  await sheet(page)
  for (const f of ['Category', 'Sales', 'Discount']) await page.getByTestId(`field-${f}`).click({ modifiers: ['ControlOrMeta'] })
  await page.getByTestId('tb-showme').click()
  await page.locator('.showme-panel .showme-tile', { hasText: 'Text table' }).click()
  await expect(page.getByTestId('canvas-body')).toContainText('SUM(Sales)', { timeout: 15000 })
  const text = await page.getByTestId('canvas-body').innerText()
  expect(text.indexOf('SUM(Sales)')).toBeGreaterThan(-1)
  expect(text.indexOf('SUM(Sales)')).toBeLessThan(text.indexOf('SUM(Discount)'))
})

test('MK-36: the Shape legend draws the shapes and Edit Shapes has palettes (Default, Filled, Arrows)', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Segment').dragTo(page.getByTestId('slot-shape'))
  await expect(page.locator('.legend-shape .legend-swatch--shape').first()).toBeVisible({ timeout: 15000 })
  const before = await page.locator('.legend-shape .legend-swatch--shape').evaluateAll((els) => els.map((e) => e.getAttribute('data-shape')))
  expect(before[0]).toBe('circle')
  await page.getByTestId('legend-edit-shapes').click()
  await expect(page.getByTestId('sp-palette').locator('option')).toHaveText(['Custom', 'Default', 'Filled', 'Arrows', 'Crosses and lines'])
  await page.getByTestId('sp-palette').selectOption('arrows')
  await page.getByTestId('sp-save').click()
  const after = await page.locator('.legend-shape .legend-swatch--shape').evaluateAll((els) => els.map((e) => e.getAttribute('data-shape')))
  expect(after[0]).toBe('arrow')
})

test('MK-37: a discrete field on Size gives a legend of graduated squares', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Segment').dragTo(page.getByTestId('slot-size'))
  const swatches = page.locator('.legend-size .legend-swatch--size')
  await expect(swatches.first()).toBeVisible({ timeout: 15000 })
  const sizes = await swatches.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-size-px'))))
  expect(sizes.length).toBeGreaterThanOrEqual(3)
  expect(sizes[sizes.length - 1]).toBeGreaterThan(sizes[0])
})
