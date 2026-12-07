// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-refline-1: dropping Reference Line opens the Edit dialog; line style reaches the rule', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-item-refline').dragTo(page.getByTestId('canvas-body'))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: '/tmp/rl.png' })
  await expect(page.getByTestId('rl-line-style')).toBeVisible()
  await page.getByTestId('rl-line-style').selectOption('dotted')
  await page.getByTestId('rl-save').click()
  await expect.poll(async () => page.locator('[data-testid=vega-view] svg [stroke-dasharray]').evaluateAll((els) => els.map((e) => e.getAttribute('stroke-dasharray')))).toContain('1,3')
})

test('ix-refline-1b: dropping further into the view also opens the dialog', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-item-refline').dragTo(page.getByTestId('canvas-body'), { targetPosition: { x: 300, y: 300 } })
  await expect(page.getByTestId('rl-scope')).toBeVisible()
})
