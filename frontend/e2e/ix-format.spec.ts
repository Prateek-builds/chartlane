// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-format-1: worksheet font reaches axes; double-click axis opens Edit Axis [SUM(Sales)]', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('dp-tab-format').click()
  await page.getByTestId('fp-area-worksheet').click()
  await page.getByTestId('pf-font-size').fill('14')
  await page.getByTestId('pf-font-color').fill('#d62728')
  await page.getByTestId('pf-font-color').blur()
  await expect(page.getByTestId('pf-font-color-swatch')).toHaveValue('#d62728')
  const tick = page.locator('[data-testid=vega-view] svg .role-axis-label text').first()
  await expect(tick).toHaveAttribute('fill', '#d62728')
  await expect(tick).toHaveAttribute('font-size', '14px')
  await page.locator('[data-testid=vega-view] svg g.role-axis[aria-label*="X-axis"] .role-axis-label text').first().dblclick({ force: true })
  await expect(page.getByRole('dialog').getByText('Edit Axis [SUM(Sales)]')).toBeVisible()
})

test('ix-toolbar-3: at 1024 wide no tb-* button is cut off and Chart Picker does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('tb-showme').click()
  const bad = await page.evaluate(() => {
    const out: string[] = []
    for (const el of Array.from(document.querySelectorAll('[data-testid^=tb-]'))) {
      const r = (el as HTMLElement).getBoundingClientRect()
      if (r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1)) out.push(el.getAttribute('data-testid') ?? '')
    }
    return out
  })
  expect(bad).toEqual([])
  expect(await page.evaluate(() => document.scrollingElement?.scrollLeft ?? 0)).toBe(0)
})
