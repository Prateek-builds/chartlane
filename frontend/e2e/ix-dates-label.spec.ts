// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-dates-6: exact month labels read January 2022', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('shelf-columns').getByTestId('pill').first().click({ button: 'right' })
  await page.getByTestId('menu-trunc-month').click()
  // DT-14: an exact date is a continuous (green) axis: "Jan 2022"
  const pill = page.getByTestId('shelf-columns').getByTestId('pill').first()
  await expect(pill).toHaveClass(/pill-continuous/)
  const labels = async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).join('|')
  await expect.poll(labels).toContain('Jan 2022')
  // discrete: "January 2022"
  await pill.click({ button: 'right' })
  await page.getByTestId('menu-discrete').click()
  await expect.poll(labels).toContain('January 2022')
})
