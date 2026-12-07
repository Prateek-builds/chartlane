// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// The extract run table fits its panel at 1024 and 1280 px (Status, Rows and Error stay visible).
test('extract run table fits the data source panel', async ({ page }) => {
  test.setTimeout(240000);
  const here = path.resolve(process.cwd(), 'src/server/e2e');
  globalThis.__dirname = here;
  const { api, runWorker, TMP } = await import('./helpers');
  const stamp = Date.now();
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const file = path.join(TMP, `m8y_${stamp}.duckdb`);
  child_process.execFileSync(path.resolve(here, '../../../../backend/.venv/bin/python'), ['-c', [
    'import duckdb', `con = duckdb.connect(${JSON.stringify(file)})`,
    'con.execute("CREATE TABLE sales (id INT, region VARCHAR, sales DOUBLE)")',
    `con.execute("INSERT INTO sales VALUES (1, 'North', 10.5)")`, 'con.close()'].join('\n')], { stdio: 'inherit' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8y ${stamp}` });
  const ds = await api(page, 'POST', '/datasources/publish', { name: `M8y DS ${stamp}`, projectId: project.id, connectionType: 'duckdb',
    content: { kind: 'duckdb', connection: { database: file }, table: 'sales', extract: { enabled: true, mode: 'full' } } });
  await api(page, 'POST', `/datasources/${ds.id}/refresh`, { mode: 'full' });
  runWorker(3);

  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 768 });
    await page.goto(`/server#/datasources/${ds.id}`);
    await page.reload();
    const row = page.getByTestId('extract-run-0');
    await expect(row).toContainText('success');
    const wrap = page.locator('.srv-datasource-extract-table-wrap');
    const m = await wrap.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(m.scroll).toBeLessThanOrEqual(m.client + 1);                       // nothing runs past the box: no horizontal scrolling needed
    const wrapBox = await wrap.boundingBox();
    for (const cell of [row.locator('td').nth(0), row.locator('td').nth(2), row.locator('td').nth(3)]) {
      const box = await cell.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width + 1);
    }
    await page.screenshot({ path: `src/server/e2e/shots/m8y-extract-table-${width}.png` });
  }
});
