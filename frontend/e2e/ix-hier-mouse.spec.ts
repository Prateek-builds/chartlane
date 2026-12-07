// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-hier-1c: a real mouse click on Expand/Collapse works', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('field-Category').click({ button: 'right' })
  await page.getByText('Create Hierarchy…').click()
  await page.getByTestId('hier-add').selectOption('Sub-Category')
  await page.getByTestId('hier-save').click()
  await page.getByTestId('hier-Category Hierarchy').click()
  await page.getByTestId('hier-level-Category Hierarchy-Category').dragTo(page.getByTestId('shelf-rows'))
  const pill = page.getByTestId('shelf-rows').getByTestId('pill').first()
  const pb = (await pill.boundingBox())!
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2)

  const btn = page.getByRole('button', { name: 'Expand', exact: true })
  const box = (await btn.boundingBox())!
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.getAttribute('aria-label') ?? e.className) : null }, [cx, cy])
  expect(hit).toBe('Expand')
  await page.mouse.move(cx, cy)
  await page.mouse.click(cx, cy)
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(2)
  const pb2 = (await page.getByTestId('shelf-rows').getByTestId('pill').first().boundingBox())!
  await page.mouse.move(pb2.x + 5, pb2.y + 5)
  const c = (await page.getByRole('button', { name: 'Collapse', exact: true }).boundingBox())!
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
})
