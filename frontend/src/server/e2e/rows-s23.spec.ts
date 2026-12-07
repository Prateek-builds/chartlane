// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';

const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };
const SHOTS = 'src/server/e2e/shots';

async function api(page, method: string, path: string, body?: unknown) {
  const r = await page.request.fetch('/api/server' + path, {
    method,
    headers: H,
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(r.status(), method + ' ' + path + ' ' + (await r.text())).toBeLessThan(300);
  return r.json();
}

const workbook = (name: string) => ({
  chartlane: '0.1',
  name,
  datasources: [{ id: 'ds_sample_sales', name: 'Sample Sales' }],
  calcs: [],
  parameters: [],
  sheets: {
    'Sales by Region': { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'bar' } },
    Trend: { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'line' } },
  },
  dashboards: { Overview: { size: { mode: 'automatic' }, zones: [], actions: [] } },
  order: ['Sales by Region', 'Trend', 'Overview'],
});

test('S23 site workbook limits are enforced and can be cleared', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const suffix = Date.now();
  const project = await api(page, 'POST', '/projects', { name: `S23 Project ${suffix}` });
  const body = (name: string) => ({ name, projectId: project.id, content: workbook(name) });
  const publish = (name: string) =>
    page.request.fetch('/api/server/workbooks/publish', {
      method: 'POST',
      headers: H,
      data: JSON.stringify(body(name)),
    });

  await api(page, 'POST', '/workbooks/publish', body(`S23 First ${suffix}`));
  const workbooks = await api(page, 'GET', '/workbooks');
  expect(workbooks.total).toBeGreaterThan(0);

  await page.goto('/server#/admin/sites');
  await page.getByTestId('site-limits-1').click();
  await expect(page.getByTestId('limits-form')).toBeVisible();
  await page.getByTestId('limits-form').locator('input').first().fill(String(workbooks.total));
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('limits-form')).toHaveCount(0);

  const secondName = `S23 Second ${suffix}`;
  const blocked = await publish(secondName);
  expect(blocked.status()).toBe(409);
  const blockedBody = await blocked.json();
  expect(String(blockedBody.detail).toLowerCase()).toContain('limit');

  await page.getByTestId('site-limits-1').click();
  await expect(page.getByTestId('limits-form')).toBeVisible();
  await page.getByTestId('limits-form').locator('input').first().fill('');
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('limits-form')).toHaveCount(0);
  await expect(page.getByTestId('site-limits-summary-1')).toHaveText('No limits');

  const allowed = await publish(secondName);
  expect(allowed.status()).toBe(201);
  await page.screenshot({ path: SHOTS + '/rows-s23.png' });
});
