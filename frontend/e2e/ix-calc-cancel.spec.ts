// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-calc-2: Cancel in the calculation dialog leaves the workbook intact', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByRole('button', { name: /create|add|\+/i }).first().click()
  await page.getByText('Create Calculated Field…').first().click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText(/circular structure|Window/)).toHaveCount(0)
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
  // pill > Edit calculation… > Cancel
  await page.getByTestId('shelf-rows').getByTestId('pill').first().click({ button: 'right' })
  await page.getByTestId('menu-edit-calculation').click()
  const cancel = page.getByRole('button', { name: 'Cancel' })
  await expect(cancel).toBeVisible()
  await cancel.click()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
  await expect(page.getByTestId('field-Category')).toBeVisible()
})
