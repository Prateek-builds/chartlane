// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-annotate-1: right-click a mark, Annotate > Mark adds an editable text box with a connector', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const bar = page.locator('[data-testid=vega-view] svg .mark-rect path').first()
  await bar.hover()
  await bar.click({ button: 'right' })
  await page.getByTestId('annotate-mark').click()
  await expect(page.getByTestId('annotation-dialog-text')).toBeVisible()
  await page.getByTestId('annotation-dialog-ok').click()
  const box = page.locator('[data-testid^=annotation-an-]').first()
  await expect(box).toContainText('Category')
  await expect(page.locator('[data-testid^=annotation-line-]')).toHaveCount(1)
  await box.dblclick()
  await page.getByTestId('annotation-editor').fill('Our best seller')
  await page.getByTestId('annotation-editor').blur()
  await expect(page.getByTestId('annotation-text')).toHaveText('Our best seller')
  await bar.click({ button: 'right', position: { x: 20, y: 10 } })
  await page.getByTestId('annotate-area').click()
  await page.getByTestId('annotation-dialog-ok').click()
  await expect(page.locator('[data-testid^=annotation-line-]')).toHaveCount(2)
})

test('ix-marks-8: mark annotation prefills every field and stays inside the view', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sub-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => bars.count()).toBeGreaterThan(5)
  const last = bars.last()
  const box = (await last.boundingBox())!
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2)
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2, { button: 'right' })
  await page.getByTestId('annotate-mark').click()
  const text = await page.getByTestId('annotation-dialog-text').inputValue()
  expect(text.split('\n').length).toBeGreaterThanOrEqual(3)
  await expect(page.getByTestId('annotation-insert')).toBeVisible()
  await page.getByTestId('annotation-dialog-ok').click()
  const ann = page.locator('[data-testid^=annotation-an-]').first()
  const a = (await ann.boundingBox())!
  const body = (await page.getByTestId('canvas-body').boundingBox())!
  expect(a.x + a.width).toBeLessThanOrEqual(body.x + body.width + 1)
  expect(a.x).toBeGreaterThanOrEqual(body.x - 1)
})

test('ix-marks-9: a mark annotation follows its mark when the view is resized and goes with it when filtered out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  const bars = page.locator('[data-testid=vega-view] svg .mark-rect path')
  await expect.poll(() => bars.count()).toBe(3)
  const target = bars.nth(2)
  const b = (await target.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(500)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  await page.getByTestId('annotate-mark').click()
  await page.getByTestId('annotation-dialog-ok').click()
  const gap = async () => {
    const line = (await page.locator('[data-testid^=annotation-line-]').first().boundingBox())
    const l = await page.locator('[data-testid^=annotation-line-]').first().evaluate((el) => {
      const r = (el as SVGLineElement).getBoundingClientRect()
      return { x1: Number((el as SVGLineElement).getAttribute('x1')), y1: Number((el as SVGLineElement).getAttribute('y1')), left: r.left, top: r.top }
    })
    void line
    const overlay = (await page.getByTestId('annotations').boundingBox())!
    const ax = overlay.x + l.x1
    const ay = overlay.y + l.y1
    const all = await bars.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.right, y: r.top + r.height / 2 } }))
    return Math.min(...all.map((p) => Math.hypot(ax - p.x, ay - p.y)))
  }
  await expect.poll(gap, { timeout: 8000 }).toBeLessThan(6)
  await page.setViewportSize({ width: 1000, height: 700 })
  await expect.poll(gap, { timeout: 8000 }).toBeLessThan(6)
  // filter the annotated category out: the annotation goes
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-filters'))
  const values = await page.getByTestId('annotation-text').first().innerText()
  const name = /Category: (.+)/.exec(values)![1]!.trim()
  await page.getByTestId(`filter-value-${name}`).uncheck()
  await page.getByTestId('filter-ok').click()
  await expect(page.locator('[data-testid^=annotation-an-]')).toHaveCount(0, { timeout: 10000 })
})
