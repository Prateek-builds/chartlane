// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-marks-12: stacked bar labels sit in their own segments; measure-only + colour draws a bar', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Region').dragTo(page.getByTestId('slot-color'))
  await page.getByTestId('tb-mark-labels').click()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').count(), { timeout: 15000 }).toBeGreaterThan(8)
  const labels = await page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').evaluateAll((els) => els.filter((e) => (e as SVGElement).style.display !== 'none').map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] }))
  // within each row (same y) the labels have different x
  const byY = new Map<number, number[]>()
  for (const [x, y] of labels) byY.set(y!, [...(byY.get(y!) ?? []), x!])
  for (const xs of byY.values()) expect(new Set(xs).size).toBe(xs.length)
  expect(labels.length).toBeGreaterThan(5)
})

test('ix-marks-12: only a measure on Rows with a dimension on Colour draws a stacked bar on Automatic', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Region').dragTo(page.getByTestId('slot-color'))
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count(), { timeout: 15000 }).toBeGreaterThan(0)
})
test('ix-dates-6: a Line mark hovers with a tooltip showing the formatted date', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Order Date').dblclick()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-line path').count(), { timeout: 15000 }).toBeGreaterThan(0)
  const pts = page.locator('[data-testid=vega-view] svg .mark-symbol path')
  await expect.poll(() => pts.count()).toBeGreaterThan(1)
  const b = (await pts.nth(1).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await expect(page.locator('#vg-tooltip-element')).toContainText('YEAR', { timeout: 5000 })
})

test('ix-marks-12: a single measure on Rows on Automatic draws one bar', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Quantity')).toBeVisible()
  await page.getByTestId('field-Quantity').dblclick()
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .mark-rect path').count(), { timeout: 15000 }).toBeGreaterThan(0)
})
