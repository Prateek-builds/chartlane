// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
type Page = import('@playwright/test').Page
// The annotation's leader end must sit on the same bar (by DOM index) in the editor, on a dashboard and in Preview.
async function anchorBar(page: Page, scope: ReturnType<Page['locator']>) {
  const line = scope.locator('[data-testid^=annotation-line-]').first()
  await expect(line).toBeVisible({ timeout: 8000 })
  // The anchor dot's centre on screen (the overlay may sit inside a CSS scale).
  const dot = (await scope.getByTestId('annotations').locator('circle').first().boundingBox())!
  const ax = dot.x + dot.width / 2
  const ay = dot.y + dot.height / 2
  const ends = await scope.locator('svg .mark-rect path').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.right, r.top + r.height / 2] }))
  const d = ends.map(([x, y]) => Math.hypot(ax - x!, ay - y!))
  const best = Math.min(...d)
  return { index: d.indexOf(best), best }
}
test('ix-marks-10: the annotation follows its mark on a dashboard and in Preview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sub-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('tb-mark-labels').click()
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => bars.count()).toBeGreaterThan(10)
  const n = await bars.count()
  const b = (await bars.nth(n - 1).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(600)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  await page.getByTestId('annotate-mark').click()
  await page.getByTestId('annotation-dialog-ok').click()
  const editor = await (async () => { await page.waitForTimeout(800); return anchorBar(page, page.getByTestId('canvas')) })()
  expect(editor.best).toBeLessThan(6)
  // A narrow window shows the 1200 px dashboard at a CSS scale below 1: the overlay sits inside that transform.
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.getByTestId('tb-new-dashboard').click()
  await page.getByTestId('dash-sheet-Sheet 1').dragTo(page.getByTestId('dash-surface'), { targetPosition: { x: 300, y: 300 } })
  const zone = page.locator('[data-testid^=dash-zone-][data-zone-type=sheet]').first()
  await expect.poll(() => zone.locator('svg .mark-rect path').count()).toBe(n)
  await page.waitForTimeout(200)
  const dash = await anchorBar(page, zone)
  expect(dash.index).toBe(editor.index)
  expect(dash.best).toBeLessThan(6)
  await page.getByTestId('tb-preview').or(page.getByTestId('dash-preview-toggle')).click()
  await page.waitForTimeout(1500)
  const preview = await anchorBar(page, page.getByTestId('dash-canvas-Sheet 1'))
  expect(preview.index).toBe(editor.index)
  expect(preview.best).toBeLessThan(6)
})
