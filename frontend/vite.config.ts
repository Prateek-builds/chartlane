// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
declare const process: { env: Record<string, string | undefined> };
/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: { port: 8750, strictPort: true, proxy: { '/api': process.env.CHARTLANE_API || 'http://localhost:8751' } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/vega')) return 'vega'
          if (id.includes('node_modules/react')) return 'react'
        },
      },
    },
  },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/setupTests.ts'], exclude: ['e2e/**', 'src/server/e2e/**', 'node_modules/**'] },
})
