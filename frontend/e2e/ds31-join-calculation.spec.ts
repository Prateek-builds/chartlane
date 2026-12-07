// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* DS-31 (real backend): the join editor's "Create Join Calculation…" drives a real join. Orders carry upper-case keys ("C1"),
 * customers lower-case ("c1"); a plain field join finds nothing, the calculation LOWER([cust_key]) matches every order.
 * HTML5 drag (table onto the physical canvas) is done here because the review tool cannot drive it. */
import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { fixtureDir, python, signIn } from './real-helpers'

test('ds31: a join calculation (LOWER of the key) joins orders to customers against a real DuckDB file', async ({ page }) => {
  const dir = fixtureDir()
  const db = join(dir, 'shop.duckdb')
  python(`
import duckdb
c = duckdb.connect(${JSON.stringify(db)})
c.execute("create table orders as select * from (values (1,'C1',10),(2,'C2',20),(3,'C1',30)) t(order_id,cust_key,amount)")
c.execute("create table customers as select * from (values ('c1','Ann'),('c2','Bob')) t(id,name)")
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
  await page.getByText('orders', { exact: true }).first().dblclick()
  await page.getByTestId('logical-table-l1').dblclick()                         // open its physical layer
  await page.getByTestId('table-list-row-main.customers').dragTo(page.locator('[data-testid^=physical-table-]').first())
  await page.getByTestId('physical-join-0').locator('svg').first().click()      // the Venn icon opens the join editor

  await page.getByRole('button', { name: 'Add clause' }).click()
  await page.getByLabel('Clause 1 left field').selectOption({ label: 'Create Join Calculation…' })
  await page.getByLabel('Clause 1 left field calculation').fill('LOWER([cust_key])')
  await page.getByLabel('Clause 1 right field').selectOption('id')
  await page.getByRole('button', { name: 'OK', exact: true }).click()

  // the preview is the real joined table: every order now has its customer's name
  const preview = page.getByTestId('model-preview')
  await expect(preview.getByTestId('dg-header-name')).toBeVisible({ timeout: 15000 })
  await expect(preview).toContainText('Ann')
  await expect(preview).toContainText('Bob')
  await expect(preview.getByText('3 rows')).toBeVisible()

  // and the worksheet reads it: Name is a field of the new source
  await page.getByTestId('ds-go-worksheet').click()
  await expect(page.getByTestId('field-name')).toBeVisible({ timeout: 15000 })
  await page.getByTestId('field-name').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-amount').dragTo(page.getByTestId('shelf-columns'))
  const view = page.locator('[data-testid=vega-view] svg')
  await expect(view).toBeVisible({ timeout: 15000 })
  await expect(view).toContainText('Ann')            // customer c1 has orders 1 and 3
  await expect(view).toContainText('Bob')
  expect(errors).toEqual([])
})
