// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// DT-22 gradient legend for a continuous date on Colour; MK-38 Path card. Real engine (workbook "sample").

async function sheet(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
}

test('DT-22: a continuous exact month on Colour gives a gradient legend with date ticks, not 36 entries', async ({ page }) => {
  await sheet(page)
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Order Date').dragTo(page.getByTestId('slot-color'))
  const pill = page.getByTestId('slot-color').locator('[data-testid=pill]').first()
  await pill.click({ button: 'right' })
  await page.getByTestId('pill-menu').getByText('Month', { exact: true }).last().click()
  await page.waitForTimeout(800)
  await pill.click({ button: 'right', force: true })
  await page.getByTestId('menu-continuous').click()
  await expect(page.getByTestId('legend-date-gradient-color')).toBeVisible({ timeout: 20000 })
  const ticks = await page.getByTestId('legend-date-ticks-color').innerText()
  expect(ticks).toMatch(/20\d\d/)
  await expect(page.locator('.legend-color .legend-item')).toHaveCount(0)
})

test('MK-38: a line has a Path card; the path field comes back on the path shelf and orders the points', async ({ page }) => {
  await sheet(page)
  const queries: string[] = []
  page.on('response', async (response) => {
    if (response.url().includes('/api/query') && response.request().method() === 'POST') queries.push(await response.text().catch(() => ''))
  })
  await page.getByTestId('field-Order Date').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible()
  await expect(page.getByTestId('slot-path')).toBeVisible()
  await page.getByTestId('field-Region').dragTo(page.getByTestId('slot-path'))
  await expect(page.getByTestId('slot-path')).toContainText('Region')
  await expect(page.locator('[data-testid=vega-view] svg .mark-line path').first()).toBeVisible({ timeout: 15000 })
  await expect.poll(() => queries.some((body) => body.includes('"shelf":"path"') && body.includes('"path"'))).toBe(true)
})
