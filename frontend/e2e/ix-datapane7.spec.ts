// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-datapane-7: convert to discrete/continuous, geographic role, collapse and resize the pane', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  // measure -> discrete: a double-click then makes a blue (discrete) pill
  await page.getByTestId('field-Quantity').click({ button: 'right' })
  await page.getByTestId('dp-convert-discrete').click()
  await page.getByTestId('field-Quantity').dblclick()
  await expect(page.locator('[data-testid=shelf-rows] [data-testid=pill]').first()).toHaveClass(/pill-discrete/)
  // geographic role on a dimension
  await page.getByTestId('field-Segment').click({ button: 'right' })
  await page.getByTestId('dp-geo-city').click()
  // collapse and expand
  const data = page.getByTestId('workspace-data')
  const w0 = (await data.boundingBox())!.width
  await page.getByTestId('datapane-collapse').click()
  await expect.poll(async () => (await data.boundingBox())!.width).toBeLessThan(40)
  await page.getByTestId('datapane-expand').click()
  await expect.poll(async () => (await data.boundingBox())!.width).toBeGreaterThan(100)
  // resize by dragging the edge
  const edge = (await page.getByTestId('datapane-resize').boundingBox())!
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge.x + 123, edge.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await data.boundingBox())!.width).toBeGreaterThan(w0 + 80)
})

test('ix-sweep-2: Default Properties is a submenu; Aggregation changes the default pill', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Sales').click({ button: 'right' })
  await page.getByTestId('dp-field-props').click()
  await expect(page.getByTestId('dp-prop-comment')).toBeVisible()
  await page.getByTestId('dp-prop-agg-AVG').click()
  await page.getByTestId('field-Sales').dblclick()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill').first()).toContainText('AVG(Sales)')
})
