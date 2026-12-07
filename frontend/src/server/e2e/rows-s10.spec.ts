// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';

const SHOTS = 'src/server/e2e/shots';
const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };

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
  chartlane: '0.1', name, datasources: [{ id: 'ds_sample_sales', name: 'Sample Sales' }], calcs: [], parameters: [],
  sheets: {
    'Sales by Region': { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'bar' } },
    Trend: { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'line' } },
  },
  dashboards: { Overview: { size: { mode: 'automatic' }, zones: [], actions: [] } },
  order: ['Sales by Region', 'Trend', 'Overview'],
});

test('row s10 revision restore and view comments', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const suffix = Date.now();
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: `S10 ${suffix}` });
  const name = `S10 Revisions ${suffix}`;
  const sheet = 'Sales by Region';
  const wb = await api(page, 'POST', '/workbooks/publish', { name, projectId: project.id, content: workbook(name) });
  const revision1 = await api(page, 'GET', `/workbooks/${wb.id}/content`);
  const withMark = (type: string) => {
    const content = JSON.parse(JSON.stringify(revision1));
    content.sheets[sheet].marks.type = type;
    return content;
  };
  await api(page, 'PUT', `/workbooks/${wb.id}/content`, { content: withMark('line'), comment: 'S10 line marks' });
  await api(page, 'PUT', `/workbooks/${wb.id}/content`, { content: withMark('area'), comment: 'S10 area marks' });

  await page.goto(`/server#/workbooks/${wb.id}`);
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-history').click();
  await expect(page.getByTestId('revision-row-3')).toBeVisible();
  await page.getByTestId('restore-1').click();
  await expect(page.getByText('Restore revision 1? The selected revision will become the current version.')).toBeVisible();
  const restoreResponse = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().includes(`/workbooks/${wb.id}/revisions/1/restore`),
  );
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  expect((await restoreResponse).status()).toBeLessThan(300);

  const detail = await api(page, 'GET', `/workbooks/${wb.id}`);
  expect(detail.currentRevision).toBe(4);
  const restored = await api(page, 'GET', `/workbooks/${wb.id}/content`);
  expect(restored).toEqual(revision1);

  await page.goto(`/server#/workbooks/${wb.id}/v/${encodeURIComponent(sheet)}`);
  await expect(page.getByTestId('view-page')).toBeVisible();
  await page.getByTestId('vt-comments').click();
  await expect(page.getByTestId('comments-panel')).toBeVisible();
  const body = `S10 comment ${suffix}`;
  await page.getByTestId('comment-input').fill(body);
  await page.getByTestId('comment-post').click();
  await expect(page.getByTestId('comments-list')).toContainText(body);
  const comments = await api(page, 'GET', `/workbooks/${wb.id}/comments`);
  expect(comments.some((comment) => comment.body === body)).toBe(true);
  await page.screenshot({ path: SHOTS + '/rows-s10.png' });
});
