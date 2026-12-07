// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// Chart Picker chart drawing against the real engine (workbook "sample").

async function selected(page: Page, fields: string[]) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  for (const f of fields) await page.getByTestId(`field-${f}`).click({ modifiers: ['ControlOrMeta'] })
  await page.getByTestId('tb-showme').click()
}

test('ix-showme-1: packed bubbles draw non-overlapping circles inside the pane, sized like SUM(Sales)', async ({ page }) => {
  await selected(page, ['Segment', 'Sales'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Packed bubbles' }).click()
  const circles = page.locator('[data-testid=vega-view] svg .mark-symbol path')
  await expect.poll(() => circles.count()).toBe(3)
  const boxes = await circles.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, r: r.width / 2 } }))
  const view = (await page.locator('[data-testid=vega-view] svg').boundingBox())!
  for (const c of boxes) {
    expect(c.r).toBeGreaterThan(20)
    expect(c.cx - c.r).toBeGreaterThanOrEqual(view.x - 1)
    expect(c.cx + c.r).toBeLessThanOrEqual(view.x + view.width + 1)
  }
  for (let a = 0; a < boxes.length; a += 1)
    for (let b = a + 1; b < boxes.length; b += 1)
      expect(Math.hypot(boxes[a].cx - boxes[b].cx, boxes[a].cy - boxes[b].cy)).toBeGreaterThanOrEqual(boxes[a].r + boxes[b].r - 1)
  expect(new Set(boxes.map((b) => Math.round(b.r))).size).toBe(3)
})

test('ix-showme-1: Gantt with a date on Columns and SUM(Sales) on Size draws bars with different starts and lengths', async ({ page }) => {
  await selected(page, ['Order Date', 'Sales'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Gantt chart' }).click()
  const bars = page.locator('[data-testid=vega-view] svg .mark-bar path, [data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => bars.count()).toBeGreaterThan(1)
  const boxes = await bars.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width) } }))
  const view = (await page.locator('[data-testid=vega-view] svg').boundingBox())!
  expect(new Set(boxes.map((b) => b.x)).size).toBeGreaterThan(1)
  expect(Math.max(...boxes.map((b) => b.w))).toBeLessThan(view.width * 0.95)
  // the axis lists dates, not Sales values like "815171.78"
  const texts = await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()
  expect(texts.some((t) => /\d{6}\.\d\d/.test(t))).toBe(false)
})

test('ix-showme-1: Bullet graph: Sales bar, qualitative bands (0-60%, 60-80% of Profit) behind it and a target tick on every bar', async ({ page }) => {
  await selected(page, ['Category', 'Sales', 'Profit'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Bullet graphs' }).click()
  // per bar: 2 bands + the bar + the target tick = 4 rects (Vega draws bars and ticks as rects)
  const marks = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
  await expect.poll(() => marks.count()).toBe(12)
  await expect(page.getByTestId('shelf-columns')).toContainText('SUM(Sales)')
  // the bands and ticks are small next to Sales here because Profit is a fraction of it; they are drawn per bar
  const widest = await marks.evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().width)))
  expect(widest).toBeGreaterThan(100) // the Sales bars
  // SM-35: the 60% / 80% bands behind each bar are wide enough to see
  const widths = await marks.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  expect(widths.filter((w) => w >= 5 && w < widest).length).toBeGreaterThanOrEqual(3)
})

test('ix-showme-1: Box-and-whisker draws one box with whiskers per segment, not one per record (50,000 rows)', async ({ page }) => {
  await selected(page, ['Segment', 'Sales'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Box-and-whisker' }).click()
  const boxes = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
  await expect.poll(() => boxes.count(), { timeout: 20000 }).toBeGreaterThanOrEqual(3)
  expect(await boxes.count()).toBeLessThanOrEqual(12) // box + median per segment, not 50,000
  const rules = page.locator('[data-testid=vega-view] svg .mark-rule.role-mark')
  expect(await rules.locator('line, path').count()).toBeLessThanOrEqual(12) // whiskers
  const xs = await boxes.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)))
  expect(new Set(xs).size).toBeGreaterThanOrEqual(3)
})

test('ix-showme-1: Gantt with Category, Order Date and Sales: bars start at their own month and the axis stays on the dates', async ({ page }) => {
  await selected(page, ['Category', 'Order Date', 'Sales'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Gantt chart' }).click()
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path, [data-testid=vega-view] svg .mark-bar.role-mark path')
  await expect.poll(() => bars.count(), { timeout: 15000 }).toBeGreaterThan(10)
  const xs = await bars.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)))
  expect(new Set(xs).size).toBeGreaterThan(10)
  // SM-36: separate bars: within a row no bar runs into the next one
  const rects = await bars.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, r: r.right, y: Math.round(r.y) } }))
  const byRow = new Map<number, { x: number; r: number }[]>()
  for (const r of rects) byRow.set(r.y, [...(byRow.get(r.y) ?? []), r])
  for (const row of byRow.values()) {
    row.sort((p, q) => p.x - q.x)
    for (let i = 1; i < row.length; i += 1) expect(row[i - 1].r).toBeLessThanOrEqual(row[i].x + 1)
  }
  expect(rects.filter((r) => r.r - r.x < 1).length).toBe(0)
  const labels = await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()
  const years = labels.flatMap((t) => (t.match(/\b(\d{4})\b/g) ?? []).map(Number))
  expect(Math.max(...years, 0)).toBeLessThan(2100)
})

test('ix-showme-1: a waterfall built through the UI: running total on Rows, Gantt Bar, Size = -Sales', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  // Size = -Sales
  await page.getByLabel('Add', { exact: true }).click()
  await page.getByText('Create Calculated Field…').click()
  await page.getByTestId('calc-name').fill('Neg Sales')
  await page.getByTestId('calc-formula').fill('-SUM([Sales])')
  await expect(page.getByTestId('calc-status')).toContainText(/valid/i, { timeout: 10000 })
  await page.getByTestId('calc-ok').click()
  await page.getByTestId('field-Sub-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  // running total of SUM(Sales)
  const pill = page.getByTestId('shelf-rows').locator('.shelf-pill').first()
  await pill.hover()
  await pill.locator('button').last().click()
  await page.getByText('Quick Table Calculation').click()
  await page.getByTestId('menu-running-total').click()
  await page.getByTestId('mark-type').selectOption({ label: 'Gantt Bar' })
  await page.getByTestId('field-Neg Sales').dragTo(page.getByTestId('slot-size'))
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path, [data-testid=vega-view] svg .mark-bar.role-mark path')
  await expect.poll(() => bars.count(), { timeout: 20000 }).toBeGreaterThan(5)
  await page.waitForTimeout(1500)
  const boxes = await bars.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), h: Math.round(r.height) } }))
  // floating bars: different tops and heights, not all starting at the baseline
  expect(new Set(boxes.map((b) => b.y)).size).toBeGreaterThan(3)
  expect(new Set(boxes.map((b) => b.h)).size).toBeGreaterThan(3)
})

test('ix-showme-1: Treemap draws one rectangle per member, sized by Sales, with the member name on it (SM-33)', async ({ page }) => {
  await selected(page, ['Sub-Category', 'Sales'])
  await page.locator('.showme-panel .showme-tile', { hasText: 'Treemap' }).click()
  const rects = page.locator('[data-testid=vega-view] svg .mark-rect.role-mark path')
  await expect.poll(() => rects.count(), { timeout: 15000 }).toBe(16)
  const labels = await page.locator('[data-testid=vega-view] svg .mark-text.role-mark text').allTextContents()
  expect(labels.length).toBeGreaterThan(5)
  expect(labels).toContain('Copiers')
  const areas = await rects.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.width * r.height }))
  expect(Math.max(...areas)).toBeGreaterThan(Math.min(...areas) * 5)
})
