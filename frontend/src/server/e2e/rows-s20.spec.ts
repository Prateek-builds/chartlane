// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('S20 exports every toolbar format and a dashboard PDF', async ({ page }) => {
  test.setTimeout(300000);
  // helpers.ts also supports CJS specs; provide its directory before loading it as ESM.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  const suffix = Date.now();
  const workbookName = `S20 Sample ${suffix}`;
  const view = 'Sales by Region';

  await page.goto('/server');
  await expect(page.getByTestId('signin-form')).toBeVisible();
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: `S20 Exports ${suffix}` });
  const wb = await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: project.id,
    content: { ...sample, name: workbookName },
  });

  await page.goto(`/server#/workbooks/${wb.id}`);
  await expect(page.getByTestId('workbook-title')).toHaveText(workbookName);
  await page.getByTestId(`wbo-view-${view}`).click();
  await expect(page.getByTestId(`view-tab-${view}`)).toBeVisible();
  await expect(
    page.frameLocator('[data-testid="view-frame"]').locator('[data-testid="render-root"]'),
  ).toHaveAttribute('data-render-ready', 'true', { timeout: 30000 });

  await page.getByTestId('vt-download').click();
  for (const kind of ['image', 'pdf', 'crosstab', 'data', 'powerpoint']) {
    await expect(page.getByTestId(`vt-download-${kind}`)).toBeVisible();
  }
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s20.png' });
  await page.keyboard.press('Escape');

  async function getExport(viewName: string, format: string) {
    const response = await page.request.get(
      `/api/server/workbooks/${wb.id}/views/${encodeURIComponent(viewName)}/export?format=${format}`,
      { timeout: 90000 },
    );
    expect(response.status(), `${viewName} export as ${format}`).toBe(200);
    return response.body();
  }

  const png = await getExport(view, 'png');
  expect(png.subarray(0, 4).toString('hex')).toBe('89504e47');
  const pdf = await getExport(view, 'pdf');
  expect(pdf.subarray(0, 4).toString('ascii')).toBe('%PDF');
  const xlsx = await getExport(view, 'xlsx');
  expect(xlsx.subarray(0, 2).toString('ascii')).toBe('PK');

  const csv = (await getExport(view, 'csv')).toString('utf8');
  expect(csv.split(/\r?\n/)[0]).toContain('Region');
  const pptx = await getExport(view, 'pptx');
  expect(pptx.subarray(0, 2).toString('ascii')).toBe('PK');
  const underlying = (await getExport(view, 'underlying')).toString('utf8');
  const underlyingHeader = underlying.split(/\r?\n/)[0];
  expect(underlyingHeader).toContain('Region');
  expect(underlyingHeader).toContain(',');

  const dashboard = Object.keys(sample.dashboards)[0];
  expect(dashboard, 'The sample workbook must contain a dashboard').toBeTruthy();
  const dashboardPdf = await getExport(dashboard, 'pdf');
  expect(dashboardPdf.subarray(0, 4).toString('ascii')).toBe('%PDF');
});
