// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';

const SHOTS = 'src/server/e2e/shots';

test('row s8 viewer favorites recents search and tag filters', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  // helpers.ts reads the sample with __dirname while being evaluated in ESM.
  globalThis.__dirname = `${process.cwd()}/src/server/e2e`;
  const { api, sample } = await import('./helpers');
  const suffix = Date.now();
  const projectName = `Row S8 Project ${suffix}`;
  const workbookName = `Row S8 Tagged ${suffix}`;
  const otherName = `Row S8 Other ${suffix}`;

  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();

  const project = await api(page, 'POST', '/projects', { name: projectName });
  const publish = (name: string, tags: string[]) =>
    api(page, 'POST', '/workbooks/publish', {
      name,
      projectId: project.id,
      content: { ...sample, name },
      tags,
    });
  const wb = await publish(workbookName, ['rowtest']);

  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('project-tree')).toContainText(projectName);
  await page.getByTestId(`tree-node-${project.id}`).click();
  await expect(page.getByTestId('content-grid')).toContainText(workbookName);
  const star = page.getByTestId('content-grid').getByText(workbookName).first().locator('xpath=ancestor::*[.//*[@data-testid="fav-toggle"]][1]').getByTestId('fav-toggle');   // the star of THIS workbook's card
  const added = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/favorites/'));
  await star.click();
  expect((await added).status()).toBeLessThan(300);                      // wait until the server has stored it

  await page.goto('/server#/favorites');
  await expect(page.getByTestId(`favorite-workbook-${wb.id}`)).toBeVisible();
  await page.getByTestId(`favorite-open-workbook-${wb.id}`).click();
  await expect(page.getByTestId('workbook-title')).toHaveText(workbookName);

  await page.goto('/server#/recents');
  const firstRecent = page.getByTestId('recents-list').locator('li').first();
  await expect(firstRecent).toHaveAttribute('data-testid', `recent-workbook-${wb.id}`);
  await expect(firstRecent).toContainText(workbookName);

  await page.getByTestId('search-input').fill(workbookName);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId(`search-result-workbook-${wb.id}`)).toBeVisible();

  await publish(otherName, []);
  await page.goto('/server#/explore');
  await page.getByTestId(`tree-node-${project.id}`).click();
  await expect(page.getByTestId('content-grid')).toContainText(workbookName);
  await expect(page.getByTestId('content-grid')).toContainText(otherName);
  await page.getByTestId('filter-tag-rowtest').click();
  await expect(page.getByTestId('filter-tag-rowtest')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('content-grid')).toContainText(workbookName);
  await expect(page.getByTestId('content-grid')).not.toContainText(otherName);
  await page.screenshot({ path: `${SHOTS}/rows-s8.png` });
});
