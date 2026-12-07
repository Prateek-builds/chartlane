// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../dashboard/DashboardView.css'),
  'utf8',
);

const rules: Record<string, string> = {};

for (const chunk of css.split('}')) {
  const openingBrace = chunk.indexOf('{');
  if (openingBrace === -1) continue;

  const selector = chunk.slice(0, openingBrace).trim();
  if (selector) {
    rules[selector] = chunk.slice(openingBrace + 1).trim();
  }
}

function declarationBlock(selector: string): string {
  const block = rules[selector];
  expect(block, `Expected an exact rule for ${selector}`).toBeDefined();
  return block ?? '';
}

function expectDeclaration(selector: string, property: string, value: string): void {
  const declarations = declarationBlock(selector)
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean);

  expect(declarations).toContain(`${property}: ${value}`);
}

describe('DashboardView published dashboard styling', () => {
  it('uses a white stage, neutral toolbar, and neutral pressed device button', () => {
    expectDeclaration('.dash-stage', 'background', '#ffffff');
    expect(declarationBlock('.dash-toolbar')).toContain('#f5f5f5');

    const pressed = declarationBlock(".dash-devices button[aria-pressed='true']");
    expect(pressed).not.toContain('#2563eb');
    expect(pressed).toContain('#d4d4d4');
  });

  it('uses a square 10px legend swatch with the standard blue', () => {
    expectDeclaration('.dash-legend-swatch', 'border-radius', '0');
    expectDeclaration('.dash-legend-swatch', 'width', '10px');
    expectDeclaration('.dash-legend-swatch', 'background', '#4e79a7');
  });

  it('contains no forbidden legacy colours or system-ui font stack', () => {
    const forbiddenColours = [
      '#1f2937',
      '#f4f6fa',
      '#dfe4ec',
      '#cfd6e1',
      '#2563eb',
      '#1d4ed8',
      '#eff6ff',
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
      '#6b7280',
      '#d1d5db',
      '#374151',
    ];
    const normalizedCss = css.toLowerCase();

    for (const colour of forbiddenColours) {
      expect(normalizedCss, `Expected ${colour} to be removed`).not.toContain(colour);
    }
    expect(normalizedCss).not.toContain('system-ui');
  });
});
