// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, test, Page } from '@playwright/test';
import * as fs from 'fs';

const SHOTS = 'src/server/e2e/shots';
const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };

async function api(page: Page, method: string, path: string, body?: unknown) {
  const r = await page.request.fetch('/api/server' + path, { method, headers: H, data: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.status(), method + ' ' + path + ' ' + (await r.text())).toBeLessThan(300);
  return r.json();
}

const workbook = (name: string) => ({
  chartlane: '0.1', name, datasources: [{ id: 'ds_sample_sales', name: 'Sample Sales' }], calcs: [], parameters: [],
  sheets: { 'Sales by Region': { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'bar' } }, 'Trend': { datasource: 'ds_sample_sales', columns: [], rows: [], marks: { type: 'line' } } },
  dashboards: { Overview: { size: { mode: 'automatic' }, zones: [], actions: [] } }, order: ['Sales by Region', 'Trend', 'Overview'],
});

async function signIn(page: Page, user: string, password: string) {
  await page.goto('/server#/signin');
  await page.getByTestId('signin-username').fill(user);
  await page.getByTestId('signin-password').fill(password);
  await page.getByTestId('signin-submit').click();
}

test('server viewer end to end', async ({ page, browser }) => {
  fs.mkdirSync(SHOTS, { recursive: true });

  // sign-in page and a wrong password
  await page.goto('/server');
  await expect(page.getByTestId('signin-form')).toBeVisible();
  await page.getByTestId('signin-username').fill('admin');
  await page.getByTestId('signin-password').fill('wrong');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('signin-error')).toContainText('Invalid username or password');
  await page.screenshot({ path: SHOTS + '/1-signin.png' });

  await page.getByTestId('signin-password').fill('admin');
  await page.getByTestId('signin-submit').click();
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect(page.getByTestId('nav-admin')).toBeVisible();

  // seed through the API as the signed-in administrator
  const analysts = await api(page, 'POST', '/groups', { name: 'analysts' });
  const viewer = await api(page, 'POST', '/users', { username: 'vic', displayName: 'Vic Viewer', password: 'viewer-pass-1', siteRole: 'Viewer' });
  await api(page, 'PUT', `/groups/${analysts.id}/members`, { userIds: [viewer.id] });
  const sales = await api(page, 'POST', '/projects', { name: 'Sales' });
  await api(page, 'POST', '/projects', { name: 'Private' });
  await api(page, 'PUT', `/projects/${sales.id}/permissions`, { rules: [{ granteeType: 'group', granteeId: analysts.id, capabilities: { Read: 'allow' } }] });
  await api(page, 'PUT', `/projects/${sales.id}/default-permissions/workbooks`, { rules: [{ granteeType: 'group', granteeId: analysts.id, capabilities: { Read: 'allow', Filter: 'allow' } }] });
  const wb = await api(page, 'POST', '/workbooks/publish', { name: 'Quarterly Revenue', projectId: sales.id, content: workbook('Quarterly Revenue'), tags: ['finance'] });
  await api(page, 'PUT', `/workbooks/${wb.id}/content`, { content: workbook('Quarterly Revenue'), comment: 'second save' });
  await api(page, 'POST', '/datasources/publish', { name: 'Sales facts', projectId: sales.id, content: { name: 'Sales facts' }, connectionType: 'duckdb' });

  // explore: tree, cards, thumbnails
  await page.goto('/server#/explore');
  await page.reload();
  await expect(page.getByTestId('project-tree')).toContainText('Sales');
  await page.getByTestId(`tree-node-${sales.id}`).click();
  await expect(page.getByTestId('content-grid')).toContainText('Quarterly Revenue');
  await expect(page.getByTestId('content-grid')).toContainText('Sales facts');
  await expect(page.locator('img[src*="/thumbnail"]').first()).toBeVisible();
  await expect(page.getByTestId('filter-tag-finance')).toBeVisible();                        // tag filter chips
  await page.getByTestId('filter-tag-finance').click();
  await expect(page.getByTestId('content-grid')).not.toContainText('Sales facts');           // the data source has no such tag
  await page.getByTestId('filter-clear').click();
  await page.screenshot({ path: SHOTS + '/2-explore.png' });

  // workbook page: views, revisions, permissions, download
  await page.getByText('Quarterly Revenue').first().click();
  await expect(page.getByTestId('workbook-title')).toHaveText('Quarterly Revenue');
  await expect(page.getByTestId('wbo-view-Trend')).toBeVisible();            // overview page lists the views
  // quick filter on the Trend sheet: Region (a column of the demo data set)
  const cur = await api(page, 'GET', `/workbooks/${wb.id}/content`);
  cur.sheets.Trend.filters = [{ field: { field: 'Region', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }, kind: 'categorical', context: false, values: [], exclude: false, show: true }];
  await api(page, 'PUT', `/workbooks/${wb.id}/content`, { content: cur });
  await page.reload();
  await page.getByTestId('wbo-view-Trend').click();
  await expect(page.getByTestId('view-tab-Trend')).toBeVisible();            // view page with the tab strip and the toolbar
  await expect(page.frameLocator('[data-testid="view-frame"]').locator('[data-testid="render-root"]')).toHaveAttribute('data-render-ready', 'true', { timeout: 20000 });   // live, read-only rendering of the view
  await page.getByTestId('vt-customviews').click();
  await expect(page.getByTestId('view-filters')).toContainText('Region');                    // quick filter panel
  await page.screenshot({ path: SHOTS + '/3a-view-page.png' });
  await page.goto(`/server#/workbooks/${wb.id}`);
  await page.getByTestId('actions-menu').click();
  await expect(page.getByTestId('action-copy')).toBeVisible();                                 // Save a copy
  await expect(page.getByTestId('action-owner')).toBeVisible();                                // Change owner (admin)
  await page.getByTestId('action-history').click();
  await expect(page.getByTestId('revision-row-2')).toContainText('second save');
  await page.screenshot({ path: SHOTS + '/3-revisions.png' });
  await page.keyboard.press('Escape');
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('action-permissions').click();
  await expect(page.getByTestId('permissions-dialog')).toBeVisible();
  await expect(page.getByTestId(`perm-row-group-${analysts.id}`)).toBeVisible();
  await page.screenshot({ path: SHOTS + '/4-permissions.png' });
  await page.keyboard.press('Escape');
  const dl = await page.request.get(`/api/server/workbooks/${wb.id}/download`);
  expect(dl.headers()['content-disposition']).toContain('Quarterly Revenue.chartlanewb.json');

  // search and favourites
  await page.getByTestId('search-input').fill('revenue');
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId(`search-result-workbook-${wb.id}`)).toBeVisible();
  await page.goto(`/server#/workbooks/${wb.id}`);
  await page.getByTestId('fav-toggle').click();
  await page.getByTestId('nav-favorites').click();
  await expect(page.getByText('Quarterly Revenue')).toBeVisible();

  // admin pages
  await page.getByTestId('nav-admin').click();
  await expect(page.getByTestId('users-table')).toContainText('vic');
  await page.screenshot({ path: SHOTS + '/5-admin-users.png' });
  await page.goto('/server#/admin/sites');
  await page.getByTestId('site-limits-1').click();
  await expect(page.getByTestId('limits-form')).toBeVisible();
  await page.screenshot({ path: SHOTS + '/5b-site-limits.png' });
  await page.keyboard.press('Escape');
  await page.goto('/server#/recents');
  await page.screenshot({ path: SHOTS + '/5c-recents.png' });
  await page.goto('/server#/admin/groups');
  await expect(page.getByTestId('groups-table')).toContainText('analysts');

  // the viewer only sees what the permissions allow
  const ctx = await browser.newContext({ baseURL: 'http://localhost:8770' });
  const vp = await ctx.newPage();
  await signIn(vp, 'vic', 'viewer-pass-1');
  await expect(vp.getByTestId('shell')).toBeVisible();
  await expect(vp.getByTestId('nav-admin')).toHaveCount(0);
  await vp.goto('/server#/explore');
  await expect(vp.getByTestId('project-tree')).toContainText('Sales');
  await expect(vp.getByTestId('project-tree')).not.toContainText('Private');
  await vp.getByTestId(`tree-node-${sales.id}`).click();
  await expect(vp.getByTestId('content-grid')).toContainText('Quarterly Revenue');
  await vp.getByText('Quarterly Revenue').first().click();
  await vp.getByTestId('actions-menu').click();
  await expect(vp.getByTestId('action-delete')).toHaveCount(0);
  await expect(vp.getByTestId('action-download')).toHaveCount(0);
  await vp.screenshot({ path: SHOTS + '/6-viewer.png' });
  // the data route enforces the same rules
  const denied = await vp.request.fetch('/api/query', { method: 'POST', headers: H, data: JSON.stringify({ workbook: { datasources: [], calcs: [], parameters: [] }, sheet: {}, workbookId: 999 }) });
  expect(denied.status()).toBe(404);
  await vp.getByTestId('user-menu').click();
  await vp.getByTestId('signout').click();
  await expect(vp.getByTestId('signin-form')).toBeVisible();
  await ctx.close();
});
