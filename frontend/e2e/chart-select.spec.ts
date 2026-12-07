// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// Rubber-band, header and legend clicks on a worksheet chart.

const bar = (page: Page) => page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
const lit = (page: Page) =>
  bar(page).evaluateAll((els) => els.filter((e) => Number(getComputedStyle(e).opacity) > 0.9).length)

async function bars(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect.poll(() => bar(page).count()).toBeGreaterThan(1)
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, ctrl = false) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(page.getByTestId('rubber-band')).toBeVisible()
  if (ctrl) await page.keyboard.down('Control')
  await page.mouse.up()
  if (ctrl) await page.keyboard.up('Control')
  await expect(page.getByTestId('rubber-band')).toHaveCount(0)
}

// A small rectangle that starts on empty plot to the right of bar n and reaches into its end.
const shortest = async (page: Page) => {
  const widths = await bar(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  return widths.map((w, i) => [w, i]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
}
const around = async (page: Page, n: number) => {
  const box = (await bar(page).nth(n).boundingBox())!
  const y = box.y + box.height / 2
  return { from: { x: box.x + box.width + 40, y: y - 15 }, to: { x: box.x + box.width - 20, y: y + 15 } }
}

test('drag a rectangle on empty space selects the bars under it; Ctrl adds', async ({ page }) => {
  await bars(page)
  const total = await bar(page).count()
  const order = await shortest(page)
  const first = await around(page, order[0])
  await drag(page, first.from, first.to)
  await expect(page.getByTestId('mark-commands')).toBeVisible()
  await expect.poll(() => lit(page)).toBe(1)
  // Ctrl-drag over another bar keeps the first one lit as well
  const second = await around(page, order[1])
  await drag(page, second.from, second.to, true)
  await expect.poll(() => lit(page)).toBe(2)
  expect(total).toBe(3)
})

test('clicking an axis header selects its marks', async ({ page }) => {
  await bars(page)
  const total = await bar(page).count()
  await page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /^[A-Z][a-z]/ }).first().click({ force: true })
  await expect(page.getByTestId('mark-commands')).toBeVisible()
  await expect.poll(() => lit(page)).toBe(1)
  expect(total).toBeGreaterThan(1)
})

test('clicking a legend entry highlights its marks; clicking it again clears', async ({ page }) => {
  await bars(page)
  await page.getByTestId('field-Segment').dragTo(page.getByTestId('slot-color'))
  await expect.poll(() => bar(page).count()).toBeGreaterThan(3)
  const entry = page.getByTestId('legend-item-Consumer')
  await expect(entry).toBeVisible()
  const total = await bar(page).count()
  expect(await lit(page)).toBe(total)
  await entry.click()
  await expect.poll(() => lit(page)).toBeLessThan(total)
  await expect(page.getByTestId('mark-commands')).toHaveCount(0)
  await entry.click()
  await expect.poll(() => lit(page)).toBe(total)
})
