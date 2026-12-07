// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../dashboard/DashboardView.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  declarations: string;
}

const rules: CssRule[] = [];
for (const match of stylesheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  rules.push({
    selector: match[1]?.trim() ?? '',
    declarations: match[2] ?? '',
  });
}

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) {
    throw new Error(`Missing CSS rule for selector: ${selector}`);
  }
  return rule.declarations;
}

function expectDeclaration(selector: string, declaration: string): void {
  expect(declarationBlock(selector)).toContain(declaration);
}

describe('dashboard worksheet frames', () => {
  it('keeps the dashboard stage and legend colours', () => {
    expectDeclaration('.dash-stage', 'background: #ffffff');
    expectDeclaration('.dash-legend-swatch', 'background: #4e79a7');
  });

  it('removes worksheet frames and authoring-only chrome in dashboard zones', () => {
    expectDeclaration('.dash-zone .chartlane-canvas', 'border: 0');
    expectDeclaration('.dash-zone .chartlane-canvas', 'background: transparent');
    expectDeclaration('.dash-zone .chartlane-canvas__header', 'min-height: 0');
    expectDeclaration('.dash-zone .chartlane-canvas__header', 'padding: 4px 4px 0');
    expectDeclaration('.dash-zone .chartlane-canvas__caption', 'display: none');
    expectDeclaration('.dash-zone .chartlane-canvas__title', 'font-size: 15px');
    expectDeclaration('.dash-zone .chartlane-canvas__error', 'border-top-width: 2px');
  });

  it('contains no forbidden legacy colours or system-ui font', () => {
    const forbiddenColours = [
      '#1f2937',
      '#f4f6fa',
      '#dfe4ec',
      '#cfd6e1',
      '#2563eb',
      '#eff6ff',
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
    ];
    const normalizedStylesheet = stylesheet.toLowerCase();

    for (const colour of forbiddenColours) {
      expect(normalizedStylesheet).not.toContain(colour);
    }
    expect(normalizedStylesheet).not.toContain('system-ui');
  });
});
