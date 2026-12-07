// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test, expect } from '@playwright/test'
test.skip(process.env.MOCK === '1', 'needs the real Sample Sales backend (E2E_API_PORT=8761 with a real uvicorn)')
async function textTable(page: import('@playwright/test').Page) {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Region').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('tb-showme').click()
  await page.locator('.showme-panel').getByText('Text table').first().click()
  await expect(page.getByTestId('crosstab')).toBeVisible({ timeout: 15000 })
}
const cellText = async (page: import('@playwright/test').Page, row: string) =>
  (await page.locator('[role=row]', { hasText: row }).first().innerText()).replace(/\s+/g, ' ')
test('AN-12: Total using Average (sheet-wide menu) averages the subtotals', async ({ page }) => {
  await textTable(page)
  await page.getByTestId('tb-totals-menu').click()
  await page.getByTestId('tm-subtotals').check()
  await page.getByTestId('tm-aggregation').selectOption('avg')
  await page.keyboard.press('Escape')
  await expect.poll(async () => cellText(page, 'Furniture Total'), { timeout: 15000 }).toMatch(/Furniture Total [\d,]+\.\d\d$/)
  expect(await cellText(page, 'Furniture Total')).toContain('4,095,663.5')
  expect(await cellText(page, 'Technology Total')).toContain('10,258,475.5')
  expect(await cellText(page, 'Office Supplies Total')).toContain('702,340.5')
  expect(await cellText(page, 'Technology Total')).toMatch(/Technology Total [\d,]+\.\d\d$/)
  expect(await cellText(page, 'Office Supplies Total')).toMatch(/Office Supplies Total [\d,]+\.\d\d$/)
})
test('AN-12: the measure pill menu has Total Using; Average there averages the totals', async ({ page }) => {
  await textTable(page)
  await page.getByTestId('tb-totals-menu').click()
  await page.getByTestId('tm-subtotals').check()
  await page.keyboard.press('Escape')
  await expect.poll(async () => cellText(page, 'Furniture Total'), { timeout: 15000 }).toContain('16,382,654')
  // the Sales pill is on the Marks label for a text table
  await page.locator('[data-testid=slot-label] [data-testid=pill]').first().click({ button: 'right' })
  await page.getByTestId('menu-total-using-avg').click()
  await expect.poll(async () => cellText(page, 'Furniture Total'), { timeout: 15000 }).toMatch(/Furniture Total [\d,]+\.\d\d$/)
  expect(await cellText(page, 'Furniture Total')).toContain('4,095,663.5')
  expect(await cellText(page, 'Technology Total')).toContain('10,258,475.5')
  expect(await cellText(page, 'Office Supplies Total')).toContain('702,340.5')
  expect(await cellText(page, 'Technology Total')).toMatch(/Technology Total [\d,]+\.\d\d$/)
  expect(await cellText(page, 'Office Supplies Total')).toMatch(/Office Supplies Total [\d,]+\.\d\d$/)
})
test('AN-12: Minimum gives numbers, not member names, in every subtotal row', async ({ page }) => {
  await textTable(page)
  await page.getByTestId('tb-totals-menu').click()
  await page.getByTestId('tm-subtotals').check()
  await page.getByTestId('tm-aggregation').selectOption('min')
  await page.keyboard.press('Escape')
  for (const g of ['Furniture', 'Office Supplies', 'Technology'])
    await expect.poll(async () => cellText(page, `${g} Total`), { timeout: 15000 }).toMatch(new RegExp(`${g} Total [\\d,]+\\.\\d\\d$`))
})

test('AN-12: the Furniture subtotal cell is exactly the average of its Region cells', async ({ page }) => {
  await textTable(page)
  await page.getByTestId('tb-totals-menu').click()
  await page.getByTestId('tm-subtotals').check()
  await page.getByTestId('tm-aggregation').selectOption('avg')
  await page.keyboard.press('Escape')
  const num = (t: string) => Number(t.replace(/[^\d.-]/g, ''))
  await expect.poll(async () => (await page.locator('.xt-total-row').count())).toBeGreaterThan(2)
  const all: string[] = []
  const rows = page.locator('[role=row]')
  for (let i = 0; i < (await rows.count()); i++) all.push((await rows.nth(i).innerText()).replace(/\s+/g, ' '))
  const total = all.find((t) => t.includes('Furniture Total'))!
  const end = all.findIndex((t) => t.includes('Furniture Total'))
  const regions = all.slice(0, end).filter((t) => /(Central|East|South|West) [\d,]/.test(t)).slice(-4).map((t) => num(t.split(' ').pop()!))
  expect(regions.length).toBe(4)
  const avg = regions.reduce((a, b) => a + b, 0) / regions.length
  expect(Math.abs(num(total.split(' ').pop()!) - avg)).toBeLessThan(0.02)
})

test('AN-12: Measure on Columns (double-click build, mark type Text): subtotals are numbers, each its own group', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('field-Sales')).toBeVisible()
  await page.getByTestId('field-Category').dblclick()
  await page.getByTestId('field-Region').dblclick()
  await page.getByTestId('field-Sales').dblclick()
  await page.getByTestId('mark-type').selectOption({ label: 'Text' })
  await page.getByTestId('tb-totals-menu').click()
  await page.getByTestId('tm-subtotals').check()
  await expect.poll(async () => cellText(page, 'Furniture Total'), { timeout: 15000 }).toContain('16,382,654')
  for (const [mode, want] of [['avg', ['4,095,663.5', '702,340.5', '10,258,475.5']], ['min', null], ['max', null]] as const) {
    await page.getByTestId('tm-aggregation').selectOption(mode)
    for (const [i, g] of ['Furniture', 'Office Supplies', 'Technology'].entries()) {
      if (want) await expect.poll(async () => cellText(page, `${g} Total`), { timeout: 15000 }).toContain(want[i])
      await expect.poll(async () => cellText(page, `${g} Total`), { timeout: 15000 }).toMatch(new RegExp(`${g} Total [\\d,]+\\.\\d\\d$`))
    }
  }
})
