// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('node-shim declarations', () => {
  it('declares the Node APIs used by stylesheet tests', () => {
    const source = readFileSync(join(__dirname, 'node-shim.d.ts'), 'utf8');

    expect(source).toContain("declare module 'node:fs'");
    expect(source).toContain('declare const __dirname: string');
  });
});
