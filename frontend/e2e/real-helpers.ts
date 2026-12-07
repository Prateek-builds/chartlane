// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

/* Helpers for the real-backend specs (no MOCK). Start the backend first, then run with E2E_WEB_PORT/E2E_API_PORT:
 *   CHARTLANE_HOME=$(mktemp -d) CHARTLANE_ADMIN_USER=admin CHARTLANE_ADMIN_PASSWORD=e2e-pass-123 backend/.venv/bin/uvicorn chartlane.app:app --port 8794
 *   E2E_WEB_PORT=8795 E2E_API_PORT=8794 npx playwright test e2e/ds31-join-calculation.spec.ts e2e/ds32-data-interpreter.spec.ts
 * Fixture files are written with the backend's own python (E2E_PYTHON overrides it), so no binary fixtures live in the repo. */
const PYTHON = process.env.E2E_PYTHON || join(process.cwd(), '..', 'backend', '.venv', 'bin', 'python')

export function fixtureDir(): string {
  return mkdtempSync(join(tmpdir(), 'chartlane-e2e-'))
}

export function python(code: string): void {
  execFileSync(PYTHON, ['-I', '-c', code], { stdio: 'pipe' })
}

export async function signIn(page: Page): Promise<void> {
  await page.goto('/')
  const status = await page.evaluate(async ({ username, password }) => {
    const res = await fetch('/api/server/auth/signin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) })
    return res.status
  }, { username: process.env.E2E_USER || 'admin', password: process.env.E2E_PASSWORD || 'e2e-pass-123' })
  if (status !== 200) throw new Error(`sign-in failed (${status}); start the backend with CHARTLANE_ADMIN_USER/CHARTLANE_ADMIN_PASSWORD`)
  await page.goto('/')
}
