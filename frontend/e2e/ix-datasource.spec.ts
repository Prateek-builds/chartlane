// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 4a294c3. Tableau: the Data Source tab opens the data source page of the CURRENT connection (connection, tables, canvas, preview grid). */
import { test, expect } from '@playwright/test'

test('ix-datasource-1: the Data Source tab shows the current source with its tables and a preview grid', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('tab-datasource').click()
  await expect(page.getByTestId('ds-name')).toContainText('Sample Sales')
  await expect(page.getByTestId('ds-canvas')).toBeVisible()
  await expect(page.getByText('Connect to Data')).toHaveCount(0)   // that chooser belongs to Data > New Data Source
  await expect(page.getByTestId('ds-go-worksheet')).toBeVisible()
  await expect(page.getByRole('grid').or(page.getByTestId('ds-grid'))).toBeVisible()
})

test('ix-datasource-2: Data > New Data Source (toolbar) opens the Connect chooser with Excel, Text file, servers and Published data sources', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('tb-new-datasource').click()
  for (const t of ['Excel', 'Text file', 'PostgreSQL', 'Published data sources']) await expect(page.getByText(t).first()).toBeVisible()
})

test('ix-datasource-3: published data source list rows are separated (name, project) and styled as a list', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('tb-new-datasource').click()
  await page.getByText('Published data sources').click()
  const row = page.getByRole('dialog').getByRole('listitem').first()
  await expect(row).toBeVisible()
  const text = await row.innerText()
  expect(text).not.toMatch(/[a-z]No project/)       // found: "Sales ExtractNo project" runs together
})
