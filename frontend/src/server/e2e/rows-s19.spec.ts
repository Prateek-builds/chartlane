// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const SHOTS = 'src/server/e2e/shots';
// Playwright loads this spec as ESM, while helpers.ts uses the CJS __dirname global.
globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');

test('S19 data alert by UI', async ({ page }) => {
  test.setTimeout(240000);
  const { api, runWorker, readMail, sample, TMP } = await import('./helpers');
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });
  const suffix = Date.now();
  const workbookName = `S19 Alert Workbook ${suffix}`;
  const email = `s19-${suffix}@example.org`;

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const users = await api(page, 'GET', '/users');
  const admin = users.find((user) => user.username === 'admin');
  expect(admin, 'administrator account').toBeTruthy();
  await api(page, 'PATCH', `/users/${admin.id}`, { email });

  const project = await api(page, 'POST', '/projects', {
    name: `S19 Project ${suffix}`,
  });
  const workbook = await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: project.id,
    content: { ...sample, name: workbookName },
  });
  const schedule = await api(page, 'POST', '/schedules', {
    name: `S19 Schedule ${suffix}`,
    frequency: 'hourly',
    enabled: true,
  });

  const view = encodeURIComponent('Sales by Region');
  await page.goto(`/server#/workbooks/${workbook.id}/v/${view}`);
  await expect(page.getByTestId('view-tab-Sales by Region')).toBeVisible();
  await expect(page.getByTestId('vt-alerts')).toBeEnabled();
  await page.getByTestId('vt-alerts').click();
  await expect(page.getByTestId('alert-dialog')).toBeVisible();
  await page.getByTestId('alert-sheet').selectOption('Sales by Region');
  await page.getByTestId('alert-measure').fill('Sales');
  await page.getByTestId('alert-agg').selectOption('SUM');
  await page.getByTestId('alert-op').selectOption('>');
  await page.getByTestId('alert-threshold').fill('1');
  await expect(page.getByTestId('alert-schedule')).toBeEnabled();
  await page.getByTestId('alert-schedule').selectOption(String(schedule.id));
  await expect(page.getByTestId('alert-save')).toBeEnabled();
  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-dialog')).toHaveCount(0);

  const tasks = await api(page, 'GET', '/tasks');
  const alertTask = tasks.find(
    (task) => task.kind === 'data_alert' && Number(task.targetId) === Number(workbook.id),
  );
  expect(alertTask, 'alert task created through the dialog').toBeTruthy();

  await page.goto('/server#/subscriptions');
  const row = page.getByTestId(`task-row-${alertTask.id}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText(workbookName);
  const mailBefore = readMail().length;
  await page.getByTestId(`task-run-${alertTask.id}`).click();
  await expect(row).toContainText('queued');
  await page.screenshot({ path: `${SHOTS}/rows-s19.png` });

  runWorker(6);
  const messages = readMail().slice(mailBefore);
  const alertMail = messages.find((message) =>
    String(message.subject ?? '').includes('Alert'),
  );
  expect(alertMail, `alert mail in ${JSON.stringify(messages)}`).toBeTruthy();
});
