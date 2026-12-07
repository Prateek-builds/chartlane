// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { expect, Page } from '@playwright/test';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const TMP = path.join(os.tmpdir(), 'chartlane-e2e-server');
export const sample = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../../demo/workbooks/sample.json'), 'utf-8'),
);

const H = { 'X-ChartLane-Client': 'web', 'Content-Type': 'application/json' };

export async function api(page: Page, method: string, path: string, body?: unknown) {
  const r = await page.request.fetch('/api/server' + path, {
    method,
    headers: H,
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(r.status(), method + ' ' + path + ' ' + (await r.text())).toBeLessThan(300);
  return r.json();
}

export function runWorker(times = 3) {
  const cwd = path.resolve(__dirname, '../../../../backend');
  const python = path.join(cwd, '.venv/bin/python');
  const env = {
    ...process.env,
    CHARTLANE_DEV: '1',
    CHARTLANE_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0000',
    CHARTLANE_HOME: TMP,
    CHARTLANE_DB_URL: `sqlite:///${TMP}/e2e.db`,
    CHARTLANE_RENDER_BASE_URL: 'http://localhost:8770',
    CHARTLANE_SMTP_HOST: '127.0.0.1',
    CHARTLANE_SMTP_PORT: '1025',
    CHARTLANE_SMTP_FROM: 'chartlane@example.org',
    CHARTLANE_SMTP_STARTTLS: '0',
    CHARTLANE_THUMBNAILS: '1',
    CHARTLANE_EXTRACT_DIR: `${TMP}/extracts`,
    CHARTLANE_DEMO_ROWS: '500',
  };

  for (let i = 0; i < times; i++) {
    child_process.execFileSync(python, ['-m', 'chartlane.jobs.worker', '--once'], {
      cwd,
      env,
      timeout: 120000,
      stdio: 'inherit',
    });
  }
}

export function readMail() {
  const file = path.join(TMP, 'mail.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf-8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}
