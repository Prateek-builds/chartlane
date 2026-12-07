// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// SH-10: each measure pane has its own axis scale, with and without Pages. Real engine (workbook "sample").

async function sheet(page: Page, withPages: boolean) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('shelf-rows'))
  if (withPages) await page.getByTestId('field-Region').dragTo(page.getByTestId('pages-card'))
  await expect.poll(() => page.locator('[data-testid=vega-view] svg .role-axis-label text').count(), { timeout: 15000 }).toBeGreaterThan(4)
}

// the numeric labels of the value axes, grouped into panes by their vertical position
async function paneMaxima(page: Page) {
  const items = await page.locator('[data-testid=vega-view] svg .role-axis-label text').evaluateAll((els) =>
    els.map((e) => ({ t: e.textContent ?? '', y: e.getBoundingClientRect().y, x: e.getBoundingClientRect().x })))
  const parse = (t: string) => {
    const m = /^(-?[\d.]+)\s*([kMG])?$/.exec(t.replace(/,/g, '').replace('−', '-'))
    return m ? Number(m[1]) * ({ k: 1e3, M: 1e6, G: 1e9 } as Record<string, number>)[m[2] ?? ''] || Number(m[1]) * (m[2] ? ({ k: 1e3, M: 1e6, G: 1e9 } as Record<string, number>)[m[2]] : 1) : null
  }
  const nums = items.map((i) => ({ v: parse(i.t), y: i.y })).filter((i): i is { v: number; y: number } => i.v !== null)
  const sorted = [...nums].sort((a, b) => a.y - b.y)
  const mid = (sorted[0]!.y + sorted[sorted.length - 1]!.y) / 2
  const top = sorted.filter((n) => n.y < mid).map((n) => n.v)
  const bottom = sorted.filter((n) => n.y >= mid).map((n) => n.v)
  return { top: Math.max(...top), bottom: Math.max(...bottom) }
}

for (const withPages of [false, true]) {
  test(`SH-10: the Profit pane has its own axis scale (${withPages ? 'with' : 'without'} Pages)`, async ({ page }) => {
    await sheet(page, withPages)
    const { top, bottom } = await paneMaxima(page)
    // Sales (top pane) runs into the millions; Profit (bottom pane) must not share that scale
    expect(top).toBeGreaterThan(bottom * 3)
  })
}

// every numeric axis label per pane (top = Sales, bottom = Profit), as text
async function paneLabels(page: Page) {
  const items = await page.locator('[data-testid=vega-view] svg .role-axis-label text').evaluateAll((els) =>
    els.map((e) => ({ t: e.textContent ?? '', y: e.getBoundingClientRect().y })))
  const nums = items.filter((i) => /^[−-]?[\d.,]+\s*[kMG]?$/.test(i.t))
  const sorted = [...nums].sort((a, b) => a.y - b.y)
  const mid = (sorted[0]!.y + sorted[sorted.length - 1]!.y) / 2
  return { top: sorted.filter((n) => n.y < mid).map((n) => n.t).join(','), bottom: sorted.filter((n) => n.y >= mid).map((n) => n.t).join(',') }
}

test('SH-10: stepping from one Region page to the next keeps each measure axis range, and each pane keeps its own scale', async ({ page }) => {
  await sheet(page, true)
  const first = await paneLabels(page)
  await page.getByTestId('pc-forward').click()
  await expect(page.getByTestId('pc-current')).not.toHaveText('Central', { timeout: 15000 })
  await page.waitForTimeout(1500)
  const second = await paneLabels(page)
  expect(second.top).toBe(first.top)
  expect(second.bottom).toBe(first.bottom)
  expect(first.top).not.toBe(first.bottom)
  const { top, bottom } = await paneMaxima(page)
  expect(top).toBeGreaterThan(bottom * 3)
})
