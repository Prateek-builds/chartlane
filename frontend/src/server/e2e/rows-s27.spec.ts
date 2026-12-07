// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const SHOTS = 'src/server/e2e/shots';

test('S27 explore cards serve real PNG thumbnails', async ({ page }) => {
  test.setTimeout(600000);
  fs.mkdirSync(SHOTS, { recursive: true });
  const suffix = Date.now();
  const projectName = `S27 Thumbnails ${suffix}`;
  const workbookName = `S27 Sample ${suffix}`;

  // The shared helpers use __dirname; provide it before loading them as ESM.
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, runWorker, sample } = await import('./helpers');

  await page.goto('/server#/signin');
  await expect(page.getByTestId('signin-form')).toBeVisible();
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: projectName });
  await api(page, 'POST', '/workbooks/publish', {
    name: workbookName,
    projectId: project.id,
    content: { ...sample, name: workbookName },
    tags: [`s27-thumbnails-${suffix}`],
  });
  runWorker(15);

  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('project-tree')).toContainText(projectName);
  await page.getByTestId(`tree-node-${project.id}`).click();
  await expect(page.getByTestId('content-grid')).toContainText(workbookName);

  const card = page.getByRole('button', {
    name: `Open ${workbookName}`,
    exact: true,
  });
  await expect(card).toBeVisible();
  const image = card.locator('img');
  const fetchCardThumbnail = async () => {
    const src = await image.getAttribute('src');
    expect(src, 'the content card thumbnail src').toBeTruthy();
    return page.request.get(src);
  };

  let response = await fetchCardThumbnail();
  if ((response.headers()['content-type'] || '').includes('svg')) {
    runWorker(15);
    await page.reload();
    await expect(page.getByTestId('content-grid')).toContainText(workbookName);
    await expect(card).toBeVisible();
    response = await fetchCardThumbnail();
  }

  expect(response.status()).toBe(200);
  const contentType = response.headers()['content-type'] || '';
  expect(contentType).toContain('image/png');
  expect(contentType).not.toContain('svg');
  const bytes = await response.body();
  expect(bytes.subarray(0, 4).toString('hex')).toBe('89504e47');
  await page.screenshot({ path: `${SHOTS}/rows-s27.png`, fullPage: true });
});
