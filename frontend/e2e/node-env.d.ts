// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// e2e specs read process.env (MOCK, E2E_API_PORT) without @types/node; the real-backend helpers use a few node modules.
declare const process: { env: Record<string, string | undefined>; cwd(): string };
declare module 'node:child_process' { export function execFileSync(file: string, args: string[], options?: { stdio?: string }): unknown }
declare module 'node:fs' { export function mkdtempSync(prefix: string): string }
declare module 'node:os' { export function tmpdir(): string }
declare module 'node:path' { export function join(...parts: string[]): string }
