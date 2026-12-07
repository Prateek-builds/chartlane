// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
async function setup(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count()).toBe(3)
}
test('ix-sweep-1: rubber band selects the bars it crosses', async ({ page }) => {
  await setup(page)
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  const a = (await bars.nth(0).boundingBox())!
  const b = (await bars.nth(1).boundingBox())!
  await page.mouse.move(a.x + 5, a.y - 25)
  await page.mouse.down()
  await page.mouse.move(b.x + 20, b.y + b.height - 4, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByTestId('mark-commands')).toBeVisible()
  await expect.poll(async () => (await bars.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity)))).toContain('0.35')
})
test('ix-sweep-1: clicking an axis header selects its marks', async ({ page }) => {
  await setup(page)
  const label = (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: 'Furniture' }).first().boundingBox())!
  await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2)
  await expect(page.getByTestId('mark-commands')).toBeVisible()
})
test('ix-sweep-1: legend click dims the other members; right-click lists Keep Only / Exclude / View Data; size slider', async ({ page }) => {
  await setup(page)
  await page.getByTestId('slot-color').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
  await page.keyboard.press('Escape')
  await page.getByTestId('field-Category').dragTo(page.getByTestId('slot-color'))
  await expect(page.getByTestId('legend-item-Furniture')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('legend-item-Furniture').click()
  await expect.poll(async () => (await page.locator('[data-testid=vega-view] svg .mark-rect path').evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity)))).toContain('0.35')
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  const b = (await bars.nth(0).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(500)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  for (const id of ['keep', 'exclude', 'data']) await expect(page.getByTestId(`mark-menu-${id}`)).toBeVisible()
  await page.getByTestId('mark-menu-data').click()
  await expect(page.getByTestId('view-data-table')).toBeVisible()
  await page.getByTestId('view-data-close').click()
  await page.getByTestId('slot-size').click()
  await expect(page.getByTestId('size-slider')).toBeVisible()
})

test('ix-sweep-1b: the mark command bar creates a set, a group and shows the full data', async ({ page }) => {
  await setup(page)
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  await bars.nth(0).click()
  await page.getByRole('button', { name: 'Create Set' }).click()
  await expect(page.locator('.dp-item', { hasText: 'Category Set' }).first()).toBeVisible()
  await bars.nth(1).click()
  await page.getByRole('button', { name: 'Group Members' }).click()
  await expect(page.locator('.dp-item', { hasText: 'Category (group)' }).first()).toBeVisible()
  await bars.nth(2).click()
  await page.getByRole('button', { name: 'View Data' }).click()
  await expect(page.getByTestId('mark-data-table').locator('tbody tr').first()).toBeVisible({ timeout: 15000 })
  expect(await page.getByTestId('mark-data-table').locator('tbody tr').count()).toBeGreaterThan(5)
  await page.getByTestId('mark-data-close').click()
})

test('ix-marks-12-3: right-click a dimension header: Sort, Hide Header, Edit Alias…', async ({ page }) => {
  test.skip(process.env.MOCK === '1', 'needs the real backend')
  await setup(page)
  const label = async (text: string) => (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: text }).first().boundingBox())!
  const f = await label('Furniture')
  await page.mouse.click(f.x + f.width / 2, f.y + f.height / 2, { button: 'right' })
  for (const id of ['sort-asc', 'sort-desc', 'show-header', 'edit-alias', 'format']) await expect(page.getByTestId(`header-${id}`)).toBeVisible()
  await page.getByTestId('header-edit-alias').click()
  await page.getByTestId('alias-input').fill('Home')
  await page.getByTestId('alias-ok').click()
  await expect(page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: 'Home' }).first()).toBeVisible({ timeout: 10000 })
})

test('ix-marks-12-4: drag a legend member to reorder it; the card menu hides and restores the legend', async ({ page }) => {
  test.skip(process.env.MOCK === '1', 'needs the real backend')
  await setup(page)
  await page.getByTestId('field-Category').dragTo(page.getByTestId('slot-color'))
  const order = async () => (await page.locator('[data-testid^=legend-item-]').allTextContents()).map((t) => t.trim())
  await expect.poll(order, { timeout: 10000 }).toEqual(['Furniture', 'Office Supplies', 'Technology'])
  await page.getByTestId('legend-item-Technology').dragTo(page.getByTestId('legend-item-Furniture'))
  await expect.poll(order, { timeout: 10000 }).toEqual(['Technology', 'Furniture', 'Office Supplies'])
  await page.getByTestId('legend-menu').click()
  await expect(page.getByTestId('legend-highlighter')).toBeVisible()
  await page.getByTestId('legend-highlighter').click()
  await expect(page.getByTestId('tb-highlight')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('legend-menu').click()
  await page.getByTestId('legend-hide').click()
  await expect(page.getByTestId('legend-show')).toBeVisible()
  await page.getByTestId('legend-show').click()
  await expect(page.getByTestId('legend-item-Furniture')).toBeVisible()
})

test('SO-09: header Sort Ascending ranks Category by SUM(Sales) even with Region on Colour', async ({ page }) => {
  test.skip(process.env.MOCK === '1', 'needs the real backend')
  await setup(page)
  await page.getByTestId('field-Region').dragTo(page.getByTestId('slot-color'))
  await page.getByTestId('tb-mark-labels').click()
  const order = async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).filter((t) => /^(Furniture|Office Supplies|Technology)$/.test(t.trim()))
  await expect.poll(async () => (await order()).length, { timeout: 10000 }).toBe(3)
  const f = (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: 'Furniture' }).first().boundingBox())!
  await page.mouse.click(f.x + f.width / 2, f.y + f.height / 2, { button: 'right' })
  await page.getByTestId('header-sort-asc').click()
  await expect.poll(order, { timeout: 10000 }).toEqual(['Office Supplies', 'Furniture', 'Technology'])
  const o = (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: 'Office Supplies' }).first().boundingBox())!
  await page.mouse.click(o.x + o.width / 2, o.y + o.height / 2, { button: 'right' })
  await page.getByTestId('header-sort-desc').click()
  await expect.poll(order, { timeout: 10000 }).toEqual(['Technology', 'Furniture', 'Office Supplies'])
})
