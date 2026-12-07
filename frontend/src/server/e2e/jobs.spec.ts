// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test, Page } from '@playwright/test';
import * as fs from 'fs';

const SHOTS = 'src/server/e2e/shots';
const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };
const sample = JSON.parse(fs.readFileSync('../demo/workbooks/sample.json', 'utf-8'));

async function api(page: Page, method: string, path: string, body?: unknown) {
  const r = await page.request.fetch('/api/server' + path, { method, headers: H, data: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.status(), method + ' ' + path + ' ' + (await r.text())).toBeLessThan(300);
  return r.json();
}

test('schedules, subscriptions and real image/PDF/Excel exports', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.goto('/server');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const sales = await api(page, 'POST', '/projects', { name: 'Reports' });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: 'Sample', projectId: sales.id, content: sample });

  // schedule created through the admin page
  await page.goto('/server#/jobs/schedules');
  await page.reload();
  await page.getByTestId('schedule-add').click();
  const form = page.getByTestId('schedule-form');
  await form.getByLabel(/name/i).first().fill('Daily 05:15');
  await form.getByTestId('schedule-save').click();
  await expect(page.getByTestId('schedules-table')).toContainText('Daily 05:15');
  await page.screenshot({ path: SHOTS + '/7-schedules.png' });

  // subscribe from the workbook page
  await page.goto(`/server#/workbooks/${wb.id}/v/Sales%20by%20Region`);
  await page.reload();
  await expect(page.getByTestId('view-page')).toBeVisible();
  await page.getByTestId('vt-subscribe').click();
  await expect(page.getByTestId('subscribe-dialog')).toBeVisible();
  await page.getByTestId('subscribe-save').click();
  await expect(page.getByTestId('subscribe-dialog')).toHaveCount(0);        // saved: the dialog closes
  await page.goto('/server#/subscriptions');
  await expect(page.getByTestId('tasks-table')).toContainText('Subscription');
  await page.screenshot({ path: SHOTS + '/8-subscriptions.png' });

  // real exports through headless Chromium and the render page
  const png = await page.request.get(`/api/server/workbooks/${wb.id}/views/Sales%20by%20Region/export?format=png`, { timeout: 90000 });
  expect(png.status(), await png.text().catch(() => '')).toBe(200);
  const pngBytes = await png.body();
  expect(pngBytes.slice(0, 4).toString('hex')).toBe('89504e47');
  fs.writeFileSync(SHOTS + '/9-export.png', pngBytes);
  const pdf = await page.request.get(`/api/server/workbooks/${wb.id}/views/Sales%20by%20Region/export?format=pdf`, { timeout: 90000 });
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).slice(0, 4).toString()).toBe('%PDF');
  const xlsx = await page.request.get(`/api/server/workbooks/${wb.id}/views/Sales%20by%20Region/export?format=xlsx`, { timeout: 60000 });
  expect(xlsx.status()).toBe(200);
  expect((await xlsx.body()).slice(0, 2).toString()).toBe('PK');
  const csv = await page.request.get(`/api/server/workbooks/${wb.id}/views/Sales%20by%20Region/export?format=csv`);
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain('Region');

  // run history page
  await page.goto('/server#/jobs/runs');
  await expect(page.getByTestId('runs-table')).toBeVisible();
});
