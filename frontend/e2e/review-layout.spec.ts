// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// Reference test: Runs against the real backend
// on :8751 with workbook "kpi" present (demo/workbooks). Tableau's authoring window gives the view the whole
// middle of the screen; the view fills the canvas ("Entire View") and filter cards live in a right-hand panel.
import { test, expect } from '@playwright/test'

for (const [w, h, minShare, minCanvas] of [[1440, 900, 0.6, 700], [1280, 800, 0.55, 560], [1024, 768, 0.45, 380]] as const) {
  test(`canvas gets its share of the workspace at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/')
    await page.getByTestId('tb-open').click()
    await page.getByTestId('open-dialog').getByText('kpi').first().click()
    await page.getByTestId('tab-Monthly Running Sales').click()
    await expect(page.locator('[data-testid=vega-view] svg').first()).toBeVisible({ timeout: 15000 })
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
    const ws = await box('.workspace-view')
    const canvas = await box('.chartlane-canvas')
    expect(canvas.width / ws.width).toBeGreaterThanOrEqual(minShare)
    expect(canvas.width).toBeGreaterThanOrEqual(minCanvas)
    // the chart stays inside its canvas, never wider or taller than the body that holds it
    const body = await box('.chartlane-canvas__body')
    const svg = await box('[data-testid=vega-view] svg')
    expect(svg.x + svg.width).toBeLessThanOrEqual(body.x + body.width + 1)
    expect(svg.y + svg.height).toBeLessThanOrEqual(body.y + body.height + 1)
    // no filter card sticks out of the filter panel; the page has no horizontal scroll
    const aside = await box('.quick-filters')
    const card = await box('.filter-card')
    expect(card.x).toBeGreaterThanOrEqual(aside.x - 1)
    expect(card.x + card.width).toBeLessThanOrEqual(aside.x + aside.width + 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}
