// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = fs.readFileSync(
  path.join(__dirname, '../grid/Crosstab.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  body: string;
}

const rules: CssRule[] = [];
for (const chunk of stylesheet.split('}')) {
  const openingBrace = chunk.indexOf('{');
  if (openingBrace === -1) continue;

  const selector = chunk.slice(0, openingBrace).trim();
  if (!selector) continue;

  rules.push({
    selector,
    body: chunk.slice(openingBrace + 1),
  });
}

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) throw new Error(`Missing CSS rule for ${selector}`);
  return rule.body;
}

function declarations(selector: string): string[] {
  return declarationBlock(selector)
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.length > 0);
}

function expectDeclaration(selector: string, property: string, value: string): void {
  expect(declarations(selector)).toContain(`${property}: ${value}`);
}

describe('Crosstab Tableau styling', () => {
  it('uses muted, regular-weight column header values', () => {
    expectDeclaration(
      '.xt-header-value',
      'color',
      'var(--xt-header-color, var(--text-muted, #666666))',
    );
    expectDeclaration('.xt-header-value', 'font-weight', '400');
  });

  it('emphasizes totals with a plot-grey rule', () => {
    expectDeclaration('.xt-total', 'font-weight', '700');

    const totalDeclarations = declarations('.xt-total');
    expect(
      totalDeclarations.some(
        (declaration) =>
          declaration.startsWith('border') && declaration.includes('#bebebe'),
      ),
    ).toBe(true);
  });

  it('does not draw vertical rules between value cells', () => {
    expectDeclaration('.xt-cell', 'border-left', '0');
    expectDeclaration('.xt-cell', 'border-right', '0');
  });

  it('uses neutral rules and removes legacy colours and fonts', () => {
    expect(stylesheet).toContain('#cbcbcb');

    const lowerStylesheet = stylesheet.toLowerCase();
    const forbiddenColours = [
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
    ];

    for (const colour of forbiddenColours) {
      expect(lowerStylesheet).not.toContain(colour);
    }
    expect(lowerStylesheet).not.toContain('system-ui');
  });
});
