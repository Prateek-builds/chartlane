// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-sort-1: toolbar sort ranks bars by SUM(Sales)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('tb-sort-desc').click()
  const labels = async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).filter((t) => /^(Technology|Furniture|Office Supplies)$/.test(t))
  await expect.poll(labels).toEqual(['Technology', 'Furniture', 'Office Supplies'])
  await page.getByTestId('tb-sort-asc').click()
  await expect.poll(labels).toEqual(['Office Supplies', 'Furniture', 'Technology'])
  await page.getByTestId('tb-sort-asc').click()
  await expect.poll(labels).toEqual(['Furniture', 'Office Supplies', 'Technology'])
})
