// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-set-1: Top 3 by SUM(Sales) set saves, computes and draws', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sub-Category')).toBeVisible()
  await page.getByTestId('field-Sub-Category').click({ button: 'right' })
  await page.getByText('Create Set…').click()
  await page.getByTestId('set-tab-top').click()
  await page.getByTestId('set-top-n').fill('3')
  await page.getByTestId('set-save').click()
  const setField = page.locator('.dp-item', { hasText: 'Sub-Category Set' }).first()
  await expect(setField).toBeVisible()
  await setField.dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Sub-Category').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.getByTestId('canvas-error')).toHaveCount(0)
  await expect(page.locator('[data-testid=canvas]')).toContainText('16 marks')
})
