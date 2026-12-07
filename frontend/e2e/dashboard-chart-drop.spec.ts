// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'

async function setup(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByTestId('field-Sales').dragTo(page.getByTestId('shelf-rows'))
  await page.getByTestId('field-Category').dragTo(page.getByTestId('shelf-columns'))
  await page.getByTestId('tb-new-dashboard').click()
  const surface = page.getByTestId('dash-surface')
  await page.getByTestId('dash-sheet-Sheet 1').dragTo(surface, { targetPosition: { x: 400, y: 400 } })
  await page.waitForSelector('[data-zone-type="sheet"] svg')
  return surface
}

for (const obj of ['text', 'web']) {
  test(`dragTo ${obj} onto the chart`, async ({ page }) => {
    await setup(page)
    const zone = page.locator('[data-testid^="dash-zone-"][data-zone-type="sheet"]').first()
    const box = (await zone.boundingBox())!
    const before = await page.locator('[data-testid^="dash-zone-"]').count()
    await page.getByTestId(`dash-object-${obj}`).dragTo(zone, { targetPosition: { x: box.width / 2, y: box.height / 2 } })
    await page.waitForTimeout(500)
    const after = await page.locator('[data-testid^="dash-zone-"]').count()
    console.log(obj, 'dragTo', before, '->', after)
    expect(after).toBeGreaterThan(before)
  })

  test(`real mouse drag ${obj} onto the chart`, async ({ page }) => {
    await setup(page)
    const zone = page.locator('[data-testid^="dash-zone-"][data-zone-type="sheet"]').first()
    const box = (await zone.boundingBox())!
    const src = (await page.getByTestId(`dash-object-${obj}`).boundingBox())!
    const before = await page.locator('[data-testid^="dash-zone-"]').count()
    await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 12 })
    await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 3 + 5, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(500)
    const after = await page.locator('[data-testid^="dash-zone-"]').count()
    console.log(obj, 'mouse', before, '->', after)
    expect(after).toBeGreaterThan(before)
  })
}
