// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-12 (real backend): Pivot in the model preview. Cmd/Cmd-click two columns of a real table, right-click > Pivot; the preview
 * (run by the server) turns them into Pivot Field Names / Pivot Field Values rows. The review tool cannot modifier-click (on macOS a Ctrl-click is a right-click, so Cmd is used). */
import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { fixtureDir, python, signIn } from './real-helpers'

test('ds12: Cmd/Ctrl-click two columns and Pivot them into names and values (real DuckDB)', async ({ page }) => {
  const db = join(fixtureDir(), 'quarters.duckdb')
  python(`
import duckdb
c = duckdb.connect(${JSON.stringify(db)})
c.execute("create table sales as select * from (values ('East',10,11),('West',20,21)) t(region,q1,q2)")
c.close()
`)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page)
  await page.getByTestId('tb-new-datasource').click()
  await page.getByTestId('ds-server-duckdb').click()
  await page.getByTestId('ds-field-database').fill(db)
  await page.getByTestId('ds-sign-in').click()
  await page.getByTestId('ds-relationships-toggle').click()
  await page.getByText('sales', { exact: true }).first().dblclick()
  const preview = page.getByTestId('model-preview')
  await expect(preview.getByTestId('dg-header-q1')).toBeVisible({ timeout: 15000 })

  await preview.getByTestId('dg-header-q1').click()
  await preview.getByTestId('dg-header-q2').click({ modifiers: ['Meta'] })
  await preview.getByTestId('dg-header-q2').click({ button: 'right' })
  await page.getByTestId('model-pivot-action').click()

  await expect(preview.getByTestId('dg-header-Pivot Field Names')).toBeVisible({ timeout: 15000 })
  await expect(preview.getByTestId('dg-header-Pivot Field Values')).toBeVisible()
  await expect(preview.getByTestId('dg-header-q1')).toHaveCount(0)
  await expect(preview.getByText('4 rows')).toBeVisible()                        // 2 regions x 2 pivoted columns
  await expect(preview).toContainText('q1')
  await expect(preview).toContainText('q2')
  await expect(preview).toContainText('21')                   // West q2 = 21

  // the pivot reaches the worksheet: Pivot Field Values is a measure of the new source
  await page.getByTestId('ds-go-worksheet').click()
  await expect(page.getByTestId('field-Pivot Field Names')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('field-Pivot Field Values')).toBeVisible()
  expect(errors).toEqual([])
})
