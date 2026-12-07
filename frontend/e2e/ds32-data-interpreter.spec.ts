// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-32 (real backend): "Use Data Interpreter" for an Excel upload. The sheet has a title row, a blank row and a merged
 * header ("Sales" spans two columns). Without the Interpreter the title becomes the header; with it the fields are
 * Region, Sales, Sales 2, Notes. The review tool cannot pick files, so the file chooser is driven here. */
import { test, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { fixtureDir, python, signIn } from './real-helpers'

function messyWorkbook(): string {
  const file = join(fixtureDir(), 'quarterly.xlsx')
  python(`
import pandas as pd
rows = [["Quarterly sales report", None, None, None], [None, None, None, None], ["Region", "Sales", None, "Notes"], ["East", 10, 11, "a"], ["West", 20, 21, "b"]]
pd.DataFrame(rows).to_excel(${JSON.stringify(file)}, header=False, index=False, engine="openpyxl")
`)
  return file
}

async function uploadExcel(page: Page, file: string, interpreter: boolean): Promise<void> {
  await signIn(page)
  await page.getByTestId('tb-new-datasource').click()
  const box = page.getByTestId('ds-use-interpreter')
  await expect(box).not.toBeChecked()
  if (interpreter) await box.check()
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('ds-file-excel').click()
  await (await chooser).setFiles(file)
}

test('ds32: with the Data Interpreter the title row and merged header are cleaned (real upload)', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await uploadExcel(page, messyWorkbook(), true)

  await expect(page.getByTestId('field-Region')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('field-Notes')).toBeVisible()
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await expect(page.getByTestId('field-Sales 2')).toBeVisible()            // the merged "Sales" header filled to the right, numbered
  await expect(page.getByTestId('field-Quarterly sales report')).toHaveCount(0)

  // the values are the data rows only: Region by Sales gives East and West
  await page.getByTestId('field-Region').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-columns'))
  const view = page.locator('[data-testid=vega-view] svg')
  await expect(view).toBeVisible({ timeout: 15000 })
  await expect(view).toContainText('East')
  await expect(view).toContainText('West')
  expect(errors).toEqual([])
})

test('ds32: without the Data Interpreter the same file keeps its title row as the header', async ({ page }) => {
  await uploadExcel(page, messyWorkbook(), false)
  await expect(page.getByTestId('field-Quarterly sales report')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('field-Region')).toHaveCount(0)
})
