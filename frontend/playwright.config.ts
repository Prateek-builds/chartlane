// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { defineConfig } from '@playwright/test'
// e2e runs use their own ports (8760 web, 8761 mock or API), never the dev servers on 8750/8751.
const WEB = Number(process.env.E2E_WEB_PORT || 8760)
const API = Number(process.env.E2E_API_PORT || 8761)
export default defineConfig({
  testDir: 'e2e', timeout: 60000, use: { baseURL: `http://localhost:${WEB}`, viewport: { width: 1440, height: 900 } },
  webServer: [
    ...(process.env.MOCK ? [{ command: `node mock/server.mjs`, port: API, reuseExistingServer: false, env: { MOCK_PORT: String(API) } }] : []),
    { command: `npx vite --port ${WEB} --strictPort`, port: WEB, reuseExistingServer: false, env: { CHARTLANE_API: process.env.CHARTLANE_API || `http://localhost:${API}` } },
  ],
})
