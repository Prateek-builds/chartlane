// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// ix-server-6: data source page: Schedule Extract Refresh dialog (two radios), Actions with Refresh Extracts…, Extract Refresh Schedules…, Tags…, Edit Connection….
test('data source Actions: refresh now, schedules, tags and connection', async ({ page }) => {
  test.setTimeout(240000);
  const here = path.resolve(process.cwd(), 'src/server/e2e');
  globalThis.__dirname = here;
  const { api, runWorker, TMP } = await import('./helpers');
  const stamp = Date.now();
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const file = path.join(TMP, `m8w_${stamp}.duckdb`);
  child_process.execFileSync(path.resolve(here, '../../../../backend/.venv/bin/python'), ['-c', [
    'import duckdb', `con = duckdb.connect(${JSON.stringify(file)})`,
    'con.execute("CREATE TABLE sales (id INT, region VARCHAR, sales DOUBLE)")',
    `con.execute("INSERT INTO sales VALUES (1, 'North', 10.5), (2, 'South', 20.25)")`, 'con.close()'].join('\n')], { stdio: 'inherit' });

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8w ${stamp}` });
  const ds = await api(page, 'POST', '/datasources/publish', { name: `M8w DS ${stamp}`, projectId: project.id, connectionType: 'duckdb',
    content: { kind: 'duckdb', connection: { database: file }, table: 'sales', extract: { enabled: true, mode: 'full' } } });
  const schedule = (await api(page, 'GET', '/schedules'))[0];
  await page.goto(`/server#/datasources/${ds.id}`);
  await expect(page.getByTestId('datasource-title')).toBeVisible();

  // Actions menu has the new entries
  await page.getByTestId('actions-menu').click();
  for (const key of ['refresh', 'schedules', 'tags', 'connection']) await expect(page.getByTestId(`action-extra-${key}`)).toBeVisible();
  await expect(page.getByTestId('action-extra-refresh')).toHaveText('Refresh Extracts…');
  await page.screenshot({ path: 'src/server/e2e/shots/m8w-actions.png' });

  // Schedule Extract Refresh: a dialog with two radios and the schedule picker
  await page.keyboard.press('Escape');
  await page.getByTestId('extract-schedule').click();
  await expect(page.getByText('Schedule Extract Refresh')).toBeVisible();
  await expect(page.locator('input[type=radio]')).toHaveCount(2);
  await page.getByTestId('extract-schedule-select').selectOption(String(schedule.id));
  await page.getByTestId('extract-mode-full').check();
  await page.screenshot({ path: 'src/server/e2e/shots/m8w-schedule-dialog.png' });
  await page.getByTestId('extract-save').click();
  await expect(page.getByTestId('extract-schedule-form')).toHaveCount(0);

  // Extract Refresh Schedules…: lists the schedule; Delete asks first
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-schedules').click();
  const rows = page.locator('[data-testid^="extract-schedule-row-"]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Full refresh');
  await rows.first().locator('button').click();
  await expect(page.getByText('Delete schedule?')).toBeVisible();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('extract-schedules-empty')).toBeVisible();
  await page.getByTestId('schedules-close').click();

  // Refresh Extracts… with Full: a new run appears with Mode full
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-refresh').click();
  await page.getByTestId('extract-mode-full').check();
  await page.getByTestId('refresh-run').click();
  // visible at once: a banner and a Pending row (the worker has not run yet)
  await expect(page.getByTestId('extract-pending-banner')).toContainText('queued');
  await expect(page.getByTestId('extract-pending-row')).toContainText('full');
  await expect(page.getByTestId('extract-pending-row')).toContainText('pending');
  await page.screenshot({ path: 'src/server/e2e/shots/m8w-pending.png' });
  runWorker(3);
  await expect(page.getByTestId('extract-run-0')).toContainText('full', { timeout: 30000 });
  await expect(page.getByTestId('extract-run-0')).toContainText('success');
  await expect(page.getByTestId('extract-pending-row')).toHaveCount(0);        // the pending row is replaced by the finished run
  await expect(page.getByTestId('extract-pending-banner')).toHaveCount(0);

  // Tags…
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-tags').click();
  await page.getByTestId('tags-input').fill('finance, Q4');
  await page.getByTestId('tags-save').click();
  await expect(page.getByTestId('tags-form')).toHaveCount(0);
  expect((await api(page, 'GET', `/datasources/${ds.id}`)).tags).toEqual(expect.arrayContaining(['finance', 'Q4']));

  // Edit Connection…: shows the stored connection and saves a new revision
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-connection').click();
  await expect(page.getByTestId('connection-text')).toHaveValue(/duckdb/);
  await page.getByTestId('connection-text').fill('not json');
  await page.getByTestId('connection-save').click();
  await expect(page.getByTestId('connection-error')).toContainText('valid JSON');
  await page.getByTestId('connection-text').fill(JSON.stringify({ database: file }));
  await page.getByTestId('connection-save').click();
  await expect(page.getByTestId('connection-form')).toHaveCount(0);
  expect((await api(page, 'GET', `/datasources/${ds.id}`)).currentRevision).toBe(2);
});
