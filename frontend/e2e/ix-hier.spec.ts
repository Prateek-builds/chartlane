// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test('ix-hier-1: Expand on a hierarchy pill adds the next level, Collapse removes it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('field-Category').click({ button: 'right' })
  await page.getByText('Create Hierarchy…').click()
  await page.getByTestId('hier-add').selectOption('Sub-Category')
  await page.getByTestId('hier-save').click()
  await page.getByTestId('hier-Category Hierarchy').click()
  const level = page.getByTestId('hier-level-Category Hierarchy-Category')
  await expect(level).toBeVisible()
  await level.dragTo(page.getByTestId('shelf-rows'))
  const pill = page.getByTestId('shelf-rows').getByTestId('pill').first()
  await pill.hover()
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(2)
  await page.getByTestId('shelf-rows').getByTestId('pill').first().hover()
  await page.getByRole('button', { name: 'Collapse', exact: true }).click()
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
})

test('ix-hier-1b: dragging a dimension onto another opens Create Hierarchy with both levels; the header drags its top level', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Category')).toBeVisible()
  await page.getByTestId('field-Sub-Category').dragTo(page.getByTestId('field-Category'))
  await expect(page.getByTestId('hier-level-0')).toContainText('Category')
  await expect(page.getByTestId('hier-level-1')).toContainText('Sub-Category')
  await page.getByTestId('hier-save').click()
  await page.getByTestId('hier-Category Hierarchy').dragTo(page.getByTestId('shelf-rows'))
  await expect(page.getByTestId('shelf-rows').getByTestId('pill')).toHaveCount(1)
  await expect(page.getByTestId('shelf-rows')).toContainText('Category')
})
