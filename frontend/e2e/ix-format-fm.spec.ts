// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect, type Page } from '@playwright/test'
// FM-26 rotate label, FM-27 hide field labels; real engine (workbook "sample").

async function bars(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.locator('[data-testid=vega-view] svg .role-axis-label text').first()).toBeVisible()
}

test('FM-26: Rotate Label turns the header text 90 degrees', async ({ page }) => {
  await bars(page)
  const label = page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /^[A-Z][a-z]/ }).first()
  const before = await label.evaluate((el) => el.getAttribute('transform') ?? '')
  expect(before).not.toMatch(/rotate/)
  await label.click({ button: 'right', force: true })
  await page.getByTestId('header-rotate').click()
  await expect.poll(async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').filter({ hasText: /^[A-Z][a-z]/ }).first().getAttribute('transform')) ?? '').toMatch(/rotate\((270|-90)/)
})

test('FM-27: Hide row labels removes the row field label (Category)', async ({ page }) => {
  await bars(page)
  const title = () => page.locator('[data-testid=vega-view] svg .role-axis-title text', { hasText: 'Category' }).count()
  expect(await title()).toBeGreaterThan(0)
  await page.getByTestId('dp-tab-format').click()
  await page.getByTestId('fp-area-worksheet').click()
  await page.getByTestId('pf-hide-row-labels').check()
  await expect.poll(title, { timeout: 15000 }).toBe(0)
})

async function openSample(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('tb-open').click()
  await page.getByTestId('open-dialog').getByText('sample').first().click()
  await page.getByTestId('tab-new-sheet').click()
}

test('FM-31: Default Properties > Number Format sets the default format of a field, used by every view', async ({ page }) => {
  await openSample(page)
  await page.getByTestId('field-Sales').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await page.getByTestId('dp-prop-number-format').click()
  await page.getByTestId('ff-kind').selectOption({ index: 1 })
  await page.getByTestId('ff-decimals').fill('3')
  await page.getByTestId('ff-save').click()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect.poll(async () => (await page.locator('[data-testid=vega-view] svg .role-axis-label text').allTextContents()).some((t) => /\.000$/.test(t)), { timeout: 15000 }).toBe(true)
})

test('DT-23 / DT-34: a date field has Date Format… and Date Properties… (fiscal year start, week start) that persist', async ({ page }) => {
  await openSample(page)
  await page.getByTestId('field-Order Date').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await page.getByTestId('dp-prop-date-format').click()
  await page.getByTestId('ff-date-preset').selectOption({ index: 2 })
  const chosen = await page.getByTestId('ff-date').inputValue()
  expect(chosen).not.toBe('')
  await page.getByTestId('ff-save').click()
  await page.getByTestId('field-Order Date').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await page.getByTestId('dp-prop-date-format').click()
  expect(await page.getByTestId('ff-date').inputValue()).toBe(chosen)
  await page.getByTestId('ff-close').click()
  await page.getByTestId('field-Order Date').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await page.getByTestId('dp-prop-date-props').click()
  await page.getByTestId('date-fiscal').selectOption('4')
  await page.getByTestId('date-week').selectOption('1')
  await page.getByTestId('date-props-ok').click()
  await page.getByTestId('field-Order Date').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await page.getByTestId('dp-prop-date-props').click()
  await expect(page.getByTestId('date-fiscal')).toHaveValue('4')
  await expect(page.getByTestId('date-week')).toHaveValue('1')
})

test('DT-24: Create > Custom Date… makes a calculated field (Date Value, Months)', async ({ page }) => {
  await openSample(page)
  await page.getByTestId('field-Order Date').click({ button: 'right' })
  await page.getByTestId('dp-custom-date').click()
  await expect(page.getByTestId('custom-date-name')).toHaveValue('Order Date (Months)')
  await page.getByTestId('custom-date-ok').click()
  await expect(page.getByTestId('field-Order Date (Months)')).toBeVisible()
  await page.getByTestId('field-Order Date (Months)').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.locator('[data-testid=vega-view] svg')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('canvas-body')).not.toContainText(/unable|error/i)
})
