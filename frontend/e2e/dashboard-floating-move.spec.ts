// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'

async function setup(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('tb-new-dashboard').click()
  await page.getByTestId('dash-sheet-Sheet 1').dragTo(page.getByTestId('dash-surface'), { targetPosition: { x: 400, y: 400 } })
  await page.waitForSelector('[data-zone-type="sheet"] svg')
}
const zone = (page: import('@playwright/test').Page) => page.locator('[data-testid^="dash-zone-"][data-zone-type="sheet"]').first()

test('the More options menu of a bottom zone is fully reachable', async ({ page }) => {
  await setup(page)
  await zone(page).hover()
  await zone(page).getByRole('button', { name: 'More options' }).click()
  const menu = page.getByRole('menu')
  const remove = menu.getByRole('menuitem', { name: 'Remove from Dashboard' })
  await expect(remove).toBeVisible()
  const box = (await remove.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(900)
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Ignore Actions' })).toBeVisible()
})

test('a floating zone follows the pointer when its grip is dragged', async ({ page }) => {
  await setup(page)
  const sheet = zone(page)
  await sheet.hover()
  await sheet.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Floating' }).click()
  await page.getByTestId('dash-zone-props').getByLabel('Width', { exact: true }).fill('300')
  await page.getByTestId('dash-zone-props').getByLabel('Height', { exact: true }).fill('200')
  const z = zone(page)
  const before = (await z.boundingBox())!
  await z.hover()
  const grip = z.getByTestId('zone-grip')
  const g = (await grip.boundingBox())!
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
  await page.mouse.down()
  await page.mouse.move(g.x + 120, g.y + 80, { steps: 8 })
  await page.mouse.up()
  const after = (await z.boundingBox())!
  expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(30)
})
