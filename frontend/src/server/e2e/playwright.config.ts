// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @ts-nocheck
import { defineConfig } from '@playwright/test';
import * as os from 'os';
import * as path from 'path';

// Server viewer browser test: real backend (temp database, dev mode) + vite dev server.
const tmp = path.join(os.tmpdir(), 'chartlane-e2e-server');
export default defineConfig({
  testDir: '.',
  timeout: 90000,
  workers: 1,
  use: { baseURL: 'http://localhost:8770', viewport: { width: 1440, height: 900 } },
  webServer: [
    {
      command: `python3 ../../../../tools/smtp_sink.py --port 1025 --out ${tmp}/mail.jsonl`,
      port: 1025,
      reuseExistingServer: false,
    },
    {
      command: `rm -rf ${tmp} && mkdir -p ${tmp} && cd ../../../../backend && CHARTLANE_DEV=1 CHARTLANE_SECRET=e2e-secret-e2e-secret-e2e-secret-0000 CHARTLANE_HOME=${tmp} CHARTLANE_DB_URL=sqlite:///${tmp}/e2e.db CHARTLANE_DEMO_ROWS=500 CHARTLANE_RENDER_BASE_URL=http://localhost:8770 CHARTLANE_SMTP_HOST=127.0.0.1 CHARTLANE_SMTP_PORT=1025 CHARTLANE_SMTP_FROM=chartlane@example.org CHARTLANE_SMTP_STARTTLS=0 CHARTLANE_THUMBNAILS=1 CHARTLANE_EXTRACT_DIR=${tmp}/extracts .venv/bin/uvicorn chartlane.app:app --port 8771`,
      port: 8771,
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: 'cd ../../.. && CHARTLANE_API=http://localhost:8771 npx vite --port 8770',
      port: 8770,
      reuseExistingServer: false,
    },
  ],
});
