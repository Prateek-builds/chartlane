// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-datapane-6: Sales then Profit stack on Rows', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Profit').dblclick()
  const rows = await page.getByTestId('shelf-rows').getByTestId('pill').allTextContents()
  const cols = await page.getByTestId('shelf-columns').getByTestId('pill').allTextContents()
  console.log('ROWS', JSON.stringify(rows), 'COLS', JSON.stringify(cols))
  expect(rows.length).toBe(2)
  expect(cols.length).toBe(0)
})

test('ix-datapane-6b: Sales, Category, Order Date, Profit gives two measures on Rows', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  for (const f of ['Sales', 'Category', 'Order Date', 'Profit']) await page.getByTestId(`field-${f}`).dblclick()
  const rows = await page.getByTestId('shelf-rows').getByTestId('pill').allTextContents()
  const cols = await page.getByTestId('shelf-columns').getByTestId('pill').allTextContents()
  console.log('ROWS', JSON.stringify(rows), 'COLS', JSON.stringify(cols))
  expect(rows.map((r) => r.replace('▾', ''))).toEqual(['SUM(Sales)', 'SUM(Profit)'])
  await page.waitForTimeout(2500)
  await page.screenshot({ path: '/tmp/dc6b.png' })
})
