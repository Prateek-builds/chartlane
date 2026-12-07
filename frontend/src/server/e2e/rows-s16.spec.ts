// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

test('S16 schedules and runs a full extract refresh', async ({ page }) => {
  test.setTimeout(240000);
  const here = path.resolve(process.cwd(), 'src/server/e2e');
  globalThis.__dirname = here;
  const { api, runWorker, readMail, sample, TMP } = await import('./helpers');
  const stamp = Date.now();
  const datasourceName = `S16 Extract ${stamp}`;
  const scheduleName = `S16 Daily ${stamp}`;
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });

  const file = path.join(TMP, `wh_${stamp}.duckdb`);
  const python = [
    'import duckdb',
    `con = duckdb.connect(${JSON.stringify(file)})`,
    'con.execute("CREATE TABLE sales (id INT, region VARCHAR, sales DOUBLE)")',
    `con.execute("INSERT INTO sales VALUES (1, 'North', 10.5), (2, 'South', 20.25)")`,
    'con.close()',
  ].join('\n');
  child_process.execFileSync(
    path.resolve(here, '../../../../backend/.venv/bin/python'),
    ['-c', python],
    { stdio: 'inherit' },
  );

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: `S16 Project ${stamp}` });
  const datasource = await api(page, 'POST', '/datasources/publish', {
    name: datasourceName,
    projectId: project.id,
    connectionType: 'duckdb',
    content: {
      kind: 'duckdb',
      connection: { database: file },
      table: 'sales',
      extract: { enabled: true, mode: 'full' },
    },
  });
  const schedule = await api(page, 'POST', '/schedules', {
    name: scheduleName,
    frequency: 'daily',
    timeOfDay: '05:15',
  });

  await page.goto(`/server#/datasources/${datasource.id}`);
  await expect(page.getByTestId('datasource-title')).toHaveText(datasourceName);
  await page.getByTestId('extract-schedule').click();
  const scheduleSelect = page.getByTestId('extract-schedule-select');
  await expect(scheduleSelect).toContainText(scheduleName);
  await scheduleSelect.selectOption(String(schedule.id));
  await page.getByTestId('extract-save').click();
  await expect(page.getByTestId('extract-schedule-form')).toHaveCount(0);

  const taskResponse = await api(page, 'GET', '/tasks');
  const tasks = Array.isArray(taskResponse)
    ? taskResponse
    : (taskResponse.tasks ?? taskResponse.items ?? []);
  const task = tasks.find(
    (row) => row.kind === 'extract_refresh' && Number(row.targetId) === Number(datasource.id),
  );
  expect(task, 'extract refresh task created through the data source page').toBeTruthy();
  await api(page, 'POST', `/tasks/${task.id}/run`);
  runWorker(3);

  await page.reload();
  await expect(page.getByTestId('datasource-title')).toHaveText(datasourceName);
  const panel = page.getByTestId('extract-panel');
  await expect(panel).toContainText('success');
  const latestRun = panel.getByTestId('extract-run-0');
  await expect(latestRun).toContainText('success');
  await expect(latestRun.locator('td').nth(3)).toHaveText('2');
  const freshness = page.getByTestId('extract-freshness');
  await expect(freshness).toContainText('Extract refreshed');
  await expect(freshness).toContainText('(2 rows)');
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s16.png', fullPage: true });
});
