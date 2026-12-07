// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-08 follow-up (real backend): a data source added by New Custom SQL becomes the Data pane's current source, but a sheet
 * with pills keeps querying its own source and keeps drawing. A broken sheet recovers when its source is picked again. */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { signIn } from './real-helpers'

async function expectDrawn(page: Page): Promise<void> {
  await expect(page.getByTestId('canvas-error')).toHaveCount(0)
  await expect(page.getByTestId('workspace')).toContainText('Technology')
}

test('ds08: New Custom SQL leaves the sheet on its own source; a blank sheet takes the source its first field comes from', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page)
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Profit').dblclick()
  await expectDrawn(page)
  const source = page.getByRole('combobox', { name: 'Data source', exact: true })
  const original = await source.inputValue()

  await page.getByLabel('Add', { exact: true }).click()
  await page.getByText('New Custom SQL…').click()
  const dialog = page.getByRole('dialog', { name: 'New Custom SQL' })
  await expect(dialog.getByTestId('cs-sql')).toHaveValue(/^SELECT \* FROM /)
  const relation = (await dialog.getByTestId('cs-sql').inputValue()).replace('SELECT * FROM ', '')
  await dialog.getByTestId('cs-sql').fill(`SELECT "Region", "Sales" FROM ${relation}`)
  await dialog.getByTestId('cs-submit').click()
  await expect(dialog).toHaveCount(0, { timeout: 15000 })

  // the new source is current in the pane
  await expect(source.locator('option:checked')).toHaveText('Custom SQL Query')
  await expect(page.getByTestId('field-Region')).toBeVisible()
  await expect(page.getByTestId('field-Profit')).toHaveCount(0)
  // the sheet re-queries its own source (swap forces a fresh query)
  await page.getByTestId('tb-swap').click()
  await page.waitForTimeout(1000)
  await expectDrawn(page)
  await expect(page.getByText('Unknown field')).toHaveCount(0)
  await source.selectOption(original)
  await expect(page.getByTestId('field-Profit')).toBeVisible()
  await expectDrawn(page)

  // a sheet left on a source without its fields (an older saved workbook): picking the right source again recovers it
  const made = await source.locator('option', { hasText: 'Custom SQL Query' }).getAttribute('value')
  await page.evaluate(async (id) => {
    const { useStore } = await import(/* @vite-ignore */ '/src/store/index.ts' as string)
    const state = useStore.getState()
    state.replaceSheet({ ...state.workbook.sheets[state.activeTab], datasource: id })
  }, made as string)
  await expect(page.getByTestId('canvas-error')).toBeVisible({ timeout: 15000 })
  await expect(source).toHaveValue(made as string)
  await source.selectOption(original)
  await expectDrawn(page)

  // a new sheet is on the first sheet's source; the first field placed from the new source puts the blank sheet on it
  await page.getByTestId('tab-new-sheet').click()
  await expect(source).toHaveValue(original)
  await source.selectOption({ label: 'Custom SQL Query' })
  await page.getByTestId('field-Region').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.getByTestId('workspace')).toContainText('West')
  await expect(page.getByTestId('canvas-error')).toHaveCount(0)
  expect(errors).toEqual([])
})
