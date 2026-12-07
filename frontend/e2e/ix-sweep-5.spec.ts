// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// Drop zones on the view while a field is dragged over it. Needs the real engine (workbook "sample").

async function sheet(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
}

async function dragOver(page: Page, field: string, zone: string) {
  const src = (await page.getByTestId(`field-${field}`).boundingBox())!
  const body = (await page.getByTestId('canvas-body').boundingBox())!
  await page.mouse.move(src.x + 10, src.y + 8)
  await page.mouse.down()
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2, { steps: 12 })
  const z = page.getByTestId(`field-zone-${zone}`)
  await expect(z).toBeVisible()
  const box = (await z.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
}

test('ix-sweep-5: a measure dropped on the dual-axis zone adds it and turns dual axis on', async ({ page }) => {
  await sheet(page)
  await dragOver(page, 'Profit', 'dual')
  await expect(page.getByTestId('shelf-columns')).toContainText('SUM(Profit)')
  await expect(page.getByRole('button', { name: 'Toggle dual axis' })).toHaveAttribute('aria-pressed', 'true')
})

test('ix-sweep-5: a dimension dropped on the Rows header zone adds it to Rows', async ({ page }) => {
  await sheet(page)
  await dragOver(page, 'Region', 'rows')
  await expect(page.getByTestId('shelf-rows')).toContainText('Region')
})

test('ix-sweep-5: dropping a measure near the right edge of the view makes a dual axis (vertical bars)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
  const body = (await page.getByTestId('canvas-body').boundingBox())!
  // a plain drop with no hover steps, 20px from the right edge
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('canvas-body'), { targetPosition: { x: body.width - 20, y: body.height / 2 } })
  await expect(page.getByTestId('shelf-rows')).toContainText('SUM(Profit)')
  await expect(page.getByRole('button', { name: 'Toggle dual axis' })).toHaveAttribute('aria-pressed', 'true')
})

test('ix-sweep-5: right-clicking a reference line label opens the line menu (Edit, Format, Remove)', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-item-average').dragTo(page.getByTestId('vega-view'))
  const label = page.locator('[data-testid=vega-view] svg text', { hasText: /Average:/ }).first()
  await expect(label).toBeVisible({ timeout: 15000 })
  await label.click({ button: 'right', force: true })
  await expect(page.getByTestId('line-menu')).toBeVisible()
  for (const id of ['edit', 'format', 'remove']) await expect(page.getByTestId(`line-menu-${id}`)).toBeVisible()
  await page.getByTestId('line-menu-remove').click()
  await expect(page.locator('[data-testid=vega-view] svg text', { hasText: /Average:/ })).toHaveCount(0)
})

test('ix-sweep-5: dragging a row header onto another reorders the members (manual sort)', async ({ page }) => {
  await sheet(page)
  const labels = async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).filter((t) => /^[A-Z][a-z]/.test(t))
  const before = await labels()
  expect(before.length).toBeGreaterThanOrEqual(3)
  const first = (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: before[0] }).first().boundingBox())!
  const last = (await page.locator('[data-testid=vega-view] svg .role-axis-label text', { hasText: before[before.length - 1] }).first().boundingBox())!
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect.poll(labels).toEqual([...before.slice(1), before[0]])
})

async function regionCategory(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
}
const categoryOrders = async (page: Page) => {
  const texts = await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()
  const cats = texts.filter((t) => ['Furniture', 'Office Supplies', 'Technology'].includes(t))
  const perRegion = cats.length / 4
  return [0, 1, 2, 3].map((i) => cats.slice(i * perRegion, (i + 1) * perRegion).join('|'))
}

test('ix-sweep-5: Non-nested sort gives the inner dimension one order in every Region; Nested sorts within each', async ({ page }) => {
  await regionCategory(page)
  const pill = page.getByTestId('shelf-rows').locator('.shelf-pill').nth(1)
  await pill.hover()
  await pill.locator('button').last().click()
  await page.getByTestId('pill-menu-sort').click()
  await page.getByTestId('so-field').check()
  await expect(page.getByTestId('so-nested')).toBeVisible()
  await page.getByTestId('so-non-nested').check()
  await page.getByTestId('so-desc').check()
  await page.getByTestId('so-apply').click()
  await expect.poll(async () => new Set(await categoryOrders(page)).size, { timeout: 15000 }).toBe(1)
})

test('ix-sweep-5: dragging an inner header reorders the members of that parent only (manual order per parent)', async ({ page }) => {
  await regionCategory(page)
  const before = await categoryOrders(page)
  expect(new Set(before).size).toBe(1)
  const labels = page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /^(Furniture|Office Supplies|Technology)$/ })
  const first = (await labels.nth(0).boundingBox())!
  const third = (await labels.nth(2).boundingBox())!
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => { const o = await categoryOrders(page); return o.every(Boolean) && o[0] !== before[0] }, { timeout: 15000 }).toBe(true)
  const after = await categoryOrders(page)
  // the other Regions keep the original order
  expect(after.slice(1).every((o) => o === before[0])).toBe(true)
})
