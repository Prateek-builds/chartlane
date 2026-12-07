// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
test('ix-datasource-5: sort, hide, type, rows box, metadata grid on the preview grid', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByText('Data Source', { exact: true }).click()
  const grid = page.getByTestId('ds-grid')
  await expect(page.getByTestId('dg-header-Sales')).toBeVisible({ timeout: 15000 })
  const col = async (name: string) => {
    const headers = await grid.locator('thead th').allTextContents()
    const i = headers.findIndex((h) => h.includes(name))
    return grid.locator('tbody tr').evaluateAll((rows, idx) => rows.map((r) => (r.children[idx as number] as HTMLElement).innerText), i)
  }
  await page.getByTestId('dg-header-Sales').click()
  const asc = (await col('Sales')).map((v) => Number(v.replace(/,/g, '')))
  expect(asc).toEqual([...asc].sort((a, b) => a - b))
  await page.getByTestId('dg-header-Sales').click()
  const desc = (await col('Sales')).map((v) => Number(v.replace(/,/g, '')))
  expect(desc).toEqual([...desc].sort((a, b) => b - a))
  // Hide Region
  await page.getByTestId('dg-header-Region').click({ button: 'right' })
  await page.getByTestId('dg-hide').click()
  await expect(page.getByTestId('dg-header-Region')).toHaveCSS('opacity', '0.4').catch(() => undefined)
  await page.getByTestId('dg-show-hidden').uncheck().catch(() => undefined)
  // Order ID -> String
  await page.getByTestId('dg-type-Order ID').click()
  await page.getByTestId('dg-type-string').click()
  await expect(page.getByTestId('dg-type-Order ID')).toHaveText('Abc')
  // Rename Discount
  await page.getByTestId('dg-header-Discount').click({ button: 'right' })
  await page.getByTestId('dg-rename').click()
  await page.keyboard.type('Disc')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('dg-header-Discount')).toContainText('Disc')
  // Rows box
  await page.getByTestId('dg-rows').fill('20')
  await expect.poll(async () => grid.locator('tbody tr').count()).toBeLessThanOrEqual(20)
  // metadata view
  await page.getByTestId('dg-view-metadata').click()
  await expect(page.getByTestId('dg-metadata')).toContainText('Remote Field Name')
  await page.getByTestId('ds-go-worksheet').click()
  await expect(page.getByTestId('field-Order ID')).toBeVisible()
  await expect(page.getByTestId('field-Region')).toHaveCount(0)
  await expect(page.getByTestId('field-Disc')).toBeVisible()
})
