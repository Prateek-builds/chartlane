// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../dashboard/DashboardEditor.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  body: string;
}

const rules: CssRule[] = [];
const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
let match: RegExpExecArray | null;

while ((match = rulePattern.exec(stylesheet)) !== null) {
  const selector = match[1]?.trim();
  const body = match[2]?.trim();
  if (selector && body !== undefined) {
    rules.push({ selector, body });
  }
}

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) {
    throw new Error(`No rule found for exact selector: ${selector}`);
  }
  return rule.body;
}

function declarations(selector: string): Map<string, string> {
  const result = new Map<string, string>();

  for (const declaration of declarationBlock(selector).split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;

    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim();
    if (property && value) result.set(property, value);
  }

  return result;
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  expect(declarations(selector).get(property)).toBe(value);
}

describe('DashboardEditor Tableau styling', () => {
  it('sizes and colours the dashboard sidebar', () => {
    const sidebar = declarations('.dash-sidebar');

    expect(
      sidebar.get('width') === '240px' ||
        sidebar.get('flex') === '0 0 240px',
    ).toBe(true);
    expect(sidebar.get('background')).toContain('#fafafa');
  });

  it('uses plain bold sidebar section headings', () => {
    const heading = declarations('.dash-sidebar__section h2');

    expectDeclaration('.dash-sidebar__section h2', 'text-transform', 'none');
    expect(heading.get('letter-spacing') ?? 'normal').toBe('normal');
  });

  it('styles the dashboard surface and selected zones', () => {
    const surface = declarationBlock('.dash-surface');
    expect(surface).toContain('#ffffff');
    expect(surface).toContain('#bebebe');

    expect(declarationBlock('.dash-zone--selected')).toContain('#4996b2');
  });

  it('uses the link colour for the primary button', () => {
    expect(declarationBlock('.dash-primary-button')).toContain('#196085');
  });

  it('uses the categorical legend swatch colours', () => {
    const swatchRules = rules
      .filter((rule) => rule.selector.startsWith('.dash-legend__swatches i'))
      .map((rule) => rule.body)
      .join(';');

    expect(swatchRules).toContain('#4e79a7');
    expect(swatchRules).toContain('#f28e2b');
    expect(swatchRules).toContain('#e15759');
  });

  it('contains no legacy colours or system-ui font', () => {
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
      '#edf0f5',
      '#64748b',
    ];
    const normalized = stylesheet.toLowerCase();

    for (const colour of forbiddenColours) {
      expect(normalized).not.toContain(colour);
    }
    expect(normalized).not.toContain('system-ui');
  });
});
