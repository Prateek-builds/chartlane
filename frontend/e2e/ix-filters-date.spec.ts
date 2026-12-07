// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-filters-4: date filter dialog prefills the range and Last 3 months anchors on a date', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-filters'))
  const dlg = page.getByRole('dialog').first()
  await expect(dlg.getByText('Relative date')).toBeVisible()
  await dlg.getByTestId('date-mode-range').check()
  await expect(dlg.getByLabel('Minimum')).toHaveValue('2022-01-01')
  await expect(dlg.getByLabel('Maximum')).not.toHaveValue('')
  await dlg.getByTestId('date-mode-relative').check()
  await dlg.getByTestId('rel-period').selectOption('month')
  await dlg.getByTestId('rel-lastn').check()
  await dlg.getByTestId('rel-n').fill('3')
  await dlg.getByTestId('rel-anchor').fill('2024-06-30')
  await expect(dlg.getByTestId('rel-preview')).toHaveText('2024-04-01 – 2024-06-30')
  await page.getByTestId('filter-ok').click()
  await expect(page.getByTestId('canvas-error')).toHaveCount(0)
  await expect(page.locator('[data-testid=status-bar], .chartlane-status-bar').first()).toContainText('SUM(Sales)')
  await expect.poll(async () => page.locator('[data-testid=status-bar], .chartlane-status-bar').first().innerText()).not.toContain('60,225,919')
})
