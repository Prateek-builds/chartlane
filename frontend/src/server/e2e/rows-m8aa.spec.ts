// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// M20 sweep (ix-sweep-4): Full Screen, Admin Users at 1024, Explore cards and card menu, New project dialog, description,
// search by tag, password change, Collections.
test('server sweep items', async ({ page }) => {
  test.setTimeout(300000);
  globalThis.__dirname = path.resolve(process.cwd(), 'src/server/e2e');
  const { api, sample } = await import('./helpers');
  fs.mkdirSync('src/server/e2e/shots', { recursive: true });
  const stamp = Date.now();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  const project = await api(page, 'POST', '/projects', { name: `M8aa ${stamp}` });
  const names = [];
  let wb;
  for (let i = 0; i < 4; i++) {
    const name = `M8aa WB ${i} ${stamp}`;
    names.push(name);
    wb = await api(page, 'POST', '/workbooks/publish', { name, projectId: project.id, content: { ...sample, name }, tags: i === 0 ? ['sweeptag'] : [] });
  }
  const first = (await api(page, 'GET', `/workbooks?projectId=${project.id}`)).items.find((w) => w.name === names[0]);

  // Admin > Users: every column fits at 1024 px
  await page.goto('/server#/admin/users');
  await expect(page.locator('.srv-admin-table')).toBeVisible();
  const m = await page.locator('.srv-admin-table-wrap').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(m.scroll).toBeLessThanOrEqual(m.client + 1);
  await page.screenshot({ path: 'src/server/e2e/shots/m8aa-admin-users.png' });

  // Explore: three cards per row at 1024, a "…" menu on a card
  await page.goto(`/server#/explore?projectId=${project.id}`);
  await expect(page.locator('.srv-content-card')).toHaveCount(4);
  const ys = await page.locator('.srv-content-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(ys.filter((y) => y === ys[0]).length).toBeGreaterThanOrEqual(3);
  await page.locator('.srv-content-card').first().hover();
  await page.locator('.srv-content-card').first().getByTestId('card-menu').click();
  await expect(page.getByTestId('card-menu-favorite')).toBeVisible();
  await expect(page.getByTestId('card-menu-collection')).toBeVisible();
  await page.screenshot({ path: 'src/server/e2e/shots/m8aa-explore-cards.png' });
  await page.keyboard.press('Escape');

  // New project is a dialog with name, description, parent, permissions
  await page.getByTestId('new-project').click();
  await expect(page.getByRole('dialog', { name: 'New Project' })).toBeVisible();
  await page.getByTestId('new-project-name').fill(`Child ${stamp}`);
  await page.getByTestId('new-project-description').fill('made in the dialog');
  await page.getByTestId('new-project-parent').selectOption(String(project.id));
  await page.getByTestId('new-project-mode').selectOption('locked_to_project');
  await page.getByTestId('new-project-submit').click();
  await expect(page.getByTestId('new-project-form')).toHaveCount(0);
  const projects = await api(page, 'GET', '/projects');
  const child = projects.find((p) => p.name === `Child ${stamp}`);
  expect(child.parentId).toBe(project.id);
  expect(child.description).toBe('made in the dialog');
  expect(child.contentPermissions).toBe('locked_to_project');

  // description and search by tag
  await page.goto(`/server#/workbooks/${first.id}`);
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-extra-description').click();
  await page.getByTestId('description-input').fill('Quarterly numbers for the board');
  await page.getByTestId('description-save').click();
  await expect(page.locator('.srv-wbo-description')).toHaveText('Quarterly numbers for the board');
  await page.goto('/server#/search?q=sweeptag');
  await expect(page.locator('body')).toContainText(names[0]);

  // Collections: create, add from the card menu, view, remove, delete
  await page.getByTestId('nav-toggle').isVisible().catch(() => false);
  await page.goto('/server#/collections');
  await expect(page.getByTestId('collections-page')).toBeVisible();
  await page.getByTestId('new-collection').click();
  await page.getByTestId('collection-name').fill(`Board ${stamp}`);
  await page.getByTestId('collection-create').click();
  await expect(page.getByTestId('collection-page')).toBeVisible();
  await expect(page.getByTestId('collection-empty')).toBeVisible();
  await page.goto(`/server#/explore?projectId=${project.id}`);
  await page.locator('.srv-content-card').first().hover();
  await page.locator('.srv-content-card').first().getByTestId('card-menu').click();
  await page.getByTestId('card-menu-collection').click();
  await page.locator('[data-testid^="add-to-"]:not([data-testid="add-to-new"]):not([data-testid="add-to-collection"])').first().click();
  await expect(page.getByText(`Added to Board ${stamp}.`)).toBeVisible();
  const collections = await api(page, 'GET', '/collections');
  const mine = collections.find((c) => c.name === `Board ${stamp}`);
  expect(mine.itemCount).toBe(1);
  await page.goto(`/server#/collections/${mine.id}`);
  await expect(page.getByTestId('collection-items')).toContainText('M8aa WB');
  await page.screenshot({ path: 'src/server/e2e/shots/m8aa-collection.png' });
  await page.locator('[data-testid^="collection-remove-"]').first().click();
  await expect(page.getByTestId('collection-empty')).toBeVisible();
  await page.getByTestId('collection-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('collections-empty')).toBeVisible();

  // Full Screen: a presentation view without the shell, left with Escape
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/server#/workbooks/${first.id}/v/Sales%20by%20Region`);
  await expect(page.getByTestId('vt-fullscreen')).toBeVisible();
  await page.getByTestId('vt-fullscreen').click();
  await expect(page.locator('body')).toHaveClass(/srv-presentation/);
  await expect(page.locator('.srv-shell-nav')).toBeHidden();
  await expect(page.locator('.srv-viewtoolbar')).toBeHidden();
  await expect(page.getByTestId('exit-fullscreen')).toBeVisible();
  await page.screenshot({ path: 'src/server/e2e/shots/m8aa-fullscreen.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/srv-presentation/);
  await expect(page.locator('.srv-shell-nav')).toBeVisible();

  // Password change: a local user changes it; the new one works, the old one does not
  await api(page, 'POST', '/auth/signout');
  const username = `pwuser${stamp}`;
  await page.goto('about:blank');
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  await api(page, 'POST', '/users', { username, displayName: 'Pw User', password: 'old-password-1', siteRole: 'Explorer' });
  await api(page, 'POST', '/auth/signout');
  await page.context().clearCookies();
  await page.goto('about:blank');
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill(username);
  await page.getByTestId('signin-password').fill('old-password-1');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  await page.goto('/server#/account');
  await page.getByTestId('account-pw-current').fill('old-password-1');
  await page.getByTestId('account-pw-new').fill('brand-new-pass-2');
  await page.getByTestId('account-pw-confirm').fill('brand-new-pass-2');
  await page.getByTestId('account-pw-save').click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  const ok = await page.request.post('/api/server/auth/signin', { headers: { 'X-ChartLane-Client': 'web' }, data: { username, password: 'brand-new-pass-2' } });
  expect(ok.status()).toBe(200);
  const bad = await page.request.post('/api/server/auth/signin', { headers: { 'X-ChartLane-Client': 'web' }, data: { username, password: 'old-password-1' } });
  expect(bad.status()).toBe(401);
});
