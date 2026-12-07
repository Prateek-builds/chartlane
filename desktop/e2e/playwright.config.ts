// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 120000,
  workers: 1,
  projects: [
    {
      name: "desktop-e2e",
      use: {
        browserName: "chromium",
      },
    },
  ],
});
