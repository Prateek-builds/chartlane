// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-datasource-7: the filter dialog lists every member, metadata types read the same', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByText('Data Source', { exact: true }).click()
  await expect(page.getByTestId('dg-header-Sales')).toBeVisible({ timeout: 15000 })
  await page.getByTestId('ds-filters-button').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add…' }).click()
  await page.getByTestId('dsf-field-City').click()
  await expect.poll(async () => (await page.getByTestId('dsf-count').innerText()), { timeout: 15000 }).toMatch(/of (\d+) values/)
  await page.waitForTimeout(3000)
  const text = await page.getByTestId('dsf-count').innerText()
  const total = Number(/of (\d+)/.exec(text)![1])
  expect(total).toBeGreaterThan(34)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByTestId('dg-view-metadata').click()
  const types = await page.getByTestId('dg-metadata').locator('tbody tr td:nth-child(2)').allTextContents()
  expect(types.every((t) => /^(Number \(whole\)|Number \(decimal\)|Date|Date & Time|Boolean|String)$/.test(t))).toBe(true)
})
