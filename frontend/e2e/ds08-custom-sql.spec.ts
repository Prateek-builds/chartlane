// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-08 (real backend): Data pane "+" > New Custom SQL… runs on the CURRENT connection (no URL is asked for), has Preview Results,
 * and Run adds the query as a new data source whose fields are the query's columns. */
import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { fixtureDir, python, signIn } from './real-helpers'

test('ds08: New Custom SQL uses the current connection, previews the results and adds the query as a data source', async ({ page }) => {
  const db = join(fixtureDir(), 'sales.duckdb')
  python(`
import duckdb
c = duckdb.connect(${JSON.stringify(db)})
c.execute("create table sales as select * from (values ('East',10,11),('West',20,21)) t(region,q1,q2)")
c.close()
`)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page)
  // a real server source first: connect to the DuckDB file, pick the table, go to the worksheet
  await page.getByTestId('tb-new-datasource').click()
  await page.getByTestId('ds-server-duckdb').click()
  await page.getByTestId('ds-field-database').fill(db)
  await page.getByTestId('ds-sign-in').click()
  await page.getByText('sales', { exact: true }).first().dblclick()
  await page.getByTestId('ds-go-worksheet').click()
  await expect(page.getByTestId('field-region')).toBeVisible({ timeout: 15000 })

  await page.getByLabel('Add', { exact: true }).click()
  await page.getByText('New Custom SQL…').click()
  const dialog = page.getByRole('dialog', { name: 'New Custom SQL' })
  await expect(dialog.getByTestId('cs-current-connection')).toContainText('sales.duckdb')
  await expect(dialog.getByTestId('cs-url')).toHaveCount(0)                      // no new connection URL
  await dialog.getByTestId('cs-sql').fill('select region, q1 + q2 as total from sales')
  await dialog.getByTestId('cs-preview').click()
  await expect(dialog.getByTestId('cs-preview-grid')).toContainText('total')
  await expect(dialog.getByTestId('cs-preview-grid')).toContainText('21')         // East: 10 + 11
  await expect(dialog.getByTestId('cs-preview-grid')).toContainText('41')         // West: 20 + 21

  await dialog.getByTestId('cs-submit').click()
  await expect(page.getByTestId('field-total')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('field-region')).toBeVisible()
  await expect(page.getByTestId('field-q1')).toHaveCount(0)                      // the query's columns only
  expect(errors).toEqual([])
})
