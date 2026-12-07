// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('no window.prompt in the app', () => {
  it('prompt() is unsupported in the in-app browser and Electron; only the clipboard fallback may use it', () => {
    const offenders = Object.entries(sources)
      .filter(([file]) => !/\.test\./.test(file) && !file.endsWith('ShareDialog.tsx'))
      .filter(([, text]) => /(window|globalThis)\.prompt\(/.test(text))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
