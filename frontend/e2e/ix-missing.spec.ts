// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761)')

test('DT-32: Show Missing Values keeps an empty slot and header for every missing month (discrete)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  // exact Month (the second month group in the pill menu), discrete
  const pill = page.getByTestId('shelf-columns').getByTestId('pill').first()
  await pill.click({ button: 'right' })
  await page.getByTestId('menu-trunc-month').click()
  await pill.click({ button: 'right' })
  await page.getByTestId('menu-discrete').click()
  await page.getByTestId('mark-type').selectOption({ label: 'Bar' })
  // thin the data so some months are empty: one customer
  await page.getByTestId('field-Customer Name').dragTo(page.getByTestId('shelf-filters'))
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: 'None' }).click()
  await dlg.getByRole('checkbox').nth(1).check()
  await dlg.getByRole('button', { name: 'OK' }).click()
  await page.waitForTimeout(1200)
  const before = await page.getByTestId('status-bar').innerText()
  const axisCount = async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').evaluateAll((els) => els.map((e) => e.textContent ?? ''))).filter((t) => /^[A-Z][a-z]+ \d{4}$/.test(t.trim())).length
  const labelsBefore = await axisCount()
  await pill.click({ button: 'right' })
  await page.getByTestId('pill-menu-show-missing').click()
  await page.waitForTimeout(1500)
  const after = await page.getByTestId('status-bar').innerText()
  const labelsAfter = await axisCount()
  const marks = Number((after.match(/(\d+) marks/) ?? [])[1])
  expect(marks).toBeGreaterThan(Number((before.match(/(\d+) marks/) ?? [])[1]))
  // one axis label per month the query returned, empty ones included
  expect(labelsAfter).toBe(marks)
  expect(labelsAfter).toBeGreaterThan(labelsBefore)
})
