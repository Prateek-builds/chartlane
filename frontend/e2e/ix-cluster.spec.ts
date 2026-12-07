// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761)')

test('AN-09: Cluster groups the marks and puts Clusters on Colour (legend Cluster 1..k)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  // scatter: Profit by Sales, one mark per sub-category
  await page.getByTestId('field-Sub-Category').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('field-Profit').dblclick()
  await expect(page.getByTestId('status-bar')).toContainText(/marks/)
  await page.getByTestId('dp-tab-analytics').click()
  await expect(page.getByTestId('an-item-cluster')).toBeEnabled()
  await page.getByTestId('an-item-cluster').dragTo(page.getByTestId('canvas-drop').or(page.getByTestId('vega-view')).first())
  await expect(page.getByTestId('an-cluster-options')).toBeVisible()
  // Clusters sits on Colour
  await expect(page.getByTestId('slot-color').getByTestId('pill')).toHaveCount(1)
  // the legend lists the clusters
  const legend = page.getByLabel('Legends')
  await expect(legend).toContainText('Cluster 1')
  await expect(legend).toContainText('Cluster 2')
  // a chosen k is honoured
  await page.getByTestId('an-cluster-k').selectOption('4')
  await expect(legend).toContainText('Cluster 4')
  await expect(legend).not.toContainText('Cluster 5')
  // no query error, no red pill
  await expect(page.getByText(/Unable to complete/)).toHaveCount(0)
  await expect(page.locator('[data-invalid=true]')).toHaveCount(0)
  // Save as group: a real group field appears in the data pane
  await page.getByTestId('an-cluster-save').click()
  await page.getByTestId('dp-tab-data').click()
  await expect(page.getByTestId('group-field-Clusters (Sub-Category)')).toBeVisible()
  // the engine knows it: it works as a field on Colour, with the group's members as the legend
  await page.getByTestId('dp-tab-analytics').click()
  await page.getByTestId('an-cluster-remove').click()
  await page.getByTestId('dp-tab-data').click()
  await page.getByTestId('group-field-Clusters (Sub-Category)').dragTo(page.getByTestId('slot-color'))
  await expect(page.getByLabel('Legends')).toContainText('Cluster 1')
  await expect(page.getByText(/Unable to complete/)).toHaveCount(0)
})
