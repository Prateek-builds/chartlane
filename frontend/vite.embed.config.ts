// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    lib: {
      entry: 'src/embed/index.ts',
      formats: ['iife'],
      name: 'ChartLaneEmbed',
      fileName: () => 'chartlane-embed.js',
    },
    outDir: 'dist/embed',
    emptyOutDir: false,
  },
})
