// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-sweep-5: dropping a field on the empty canvas places it; dragging two selected fields adds both', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('canvas-body'))
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
  // select Category and Region, drag one of them to Columns: both arrive
  await page.getByTestId('field-Category').click()
  await page.keyboard.down('Meta')
  await page.getByTestId('field-Region').click()
  await page.keyboard.up('Meta')
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-columns'))
  await expect(page.getByTestId('shelf-columns').getByTestId('pill')).toHaveCount(2)
})

test('ix-sweep-5: the calculation dialog leaves the data pane usable; a dragged field is written into the formula', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByRole('button', { name: /create|add|\+/i }).first().click()
  await page.getByText('Create Calculated Field…').first().click()
  await expect(page.getByTestId('calc-formula')).toBeVisible()
  await page.getByTestId('field-Profit').dragTo(page.getByTestId('calc-formula'))
  await expect(page.getByTestId('calc-formula')).toHaveValue(/\[Profit\]/)
})
