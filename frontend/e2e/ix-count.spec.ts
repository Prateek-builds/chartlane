// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-datapane-5: the generated record count counts rows', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sample Sales (Count)').dblclick()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill').first()).toContainText('CNT(Sample Sales)')
  await expect(page.locator('[data-testid=canvas]')).toContainText('50000', { timeout: 15000 })
})
