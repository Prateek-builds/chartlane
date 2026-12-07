// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('S18-S22 PDF subscription is mailed', async ({ page }) => {
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  // The shared helper uses __dirname; provide it before loading the helper as ESM.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, runWorker, readMail, sample, TMP } = await import('./helpers');
  const suffix = Date.now();
  const workbookName = `S18 Sample ${suffix}`;
  const scheduleName = `S18 Daily ${suffix}`;
  const subject = `S18 PDF ${suffix}`;

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const users = await api(page, 'GET', '/users');
  const admin = users.find((user) => user.username === 'admin');
  expect(admin).toBeTruthy();
  await api(page, 'PATCH', `/users/${admin.id}`, { email: 'admin@example.org' });

  const project = await api(page, 'POST', '/projects', { name: `S18 Project ${suffix}` });
  const workbook = await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: project.id,
    content: sample,
  });
  const schedule = await api(page, 'POST', '/schedules', {
    name: scheduleName,
    kind: 'daily',
    frequency: 'daily',
    time: '09:00',
    enabled: true,
  });

  await page.goto(`/server#/workbooks/${workbook.id}/v/Sales%20by%20Region`);
  await page.getByTestId('vt-subscribe').click();
  await expect(page.getByTestId('subscribe-dialog')).toBeVisible();
  await expect(page.getByTestId('subscribe-save')).toBeEnabled();
  await page.getByTestId('subscribe-format').selectOption('pdf');
  await page.getByTestId('subscribe-schedule').selectOption(String(schedule.id));
  await page.getByTestId('subscribe-subject').fill(subject);
  await page.getByTestId('subscribe-save').click();
  await expect(page.getByTestId('subscribe-dialog')).toHaveCount(0);

  await page.goto('/server#/subscriptions');
  const row = page.locator('tr[data-testid^="task-row-"]').filter({ hasText: workbookName });
  await expect(row).toHaveCount(1);
  const rowTestId = await row.getAttribute('data-testid');
  const taskId = rowTestId.replace('task-row-', '');
  await page.getByTestId(`task-run-${taskId}`).click();
  await expect(row.locator('[data-status]')).toHaveAttribute('data-status', 'queued');
  await page.screenshot({ path: 'src/server/e2e/shots/rows-s18-s22.png' });

  runWorker(6);
  const mail = readMail();
  const delivered = mail.some((message) =>
    String(message.subject || '').includes(subject) &&
    (message.attachments || []).some((attachment) =>
      String(attachment.filename || '').toLowerCase().endsWith('.pdf') &&
      Number(attachment.size) > 1000,
    ),
  );
  expect(delivered, `${TMP}/mail.jsonl: ${JSON.stringify(mail)}`).toBe(true);
});
