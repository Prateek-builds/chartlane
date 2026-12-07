// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../dashboard/LayoutTree.css'),
  'utf8',
);
const tsx = readFileSync(
  path.join(__dirname, '../dashboard/LayoutTree.tsx'),
  'utf8',
);

type CssRule = {
  selector: string;
  declarations: string;
};

function splitRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');

  for (const part of withoutComments.split('}')) {
    const openingBrace = part.indexOf('{');
    if (openingBrace < 0) {
      continue;
    }

    const selector = part.slice(0, openingBrace).trim();
    const declarations = part.slice(openingBrace + 1).trim();
    if (selector.length > 0) {
      rules.push({ selector, declarations });
    }
  }

  return rules;
}

const rules = splitRules(css);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) {
    throw new Error(`Missing CSS rule for selector: ${selector}`);
  }
  return rule.declarations;
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  const declarations = declarationBlock(selector)
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.length > 0);

  expect(declarations).toContain(`${property}: ${value}`);
}

describe('LayoutTree dashboard styling', () => {
  it('uses flex rows and the selected highlight colour', () => {
    expectDeclaration('.layout-tree__row', 'display', 'flex');

    const selectedSelector =
      '.layout-tree__item.is-selected > .layout-tree__row';
    expect(declarationBlock(selectedSelector)).toContain('#cfe3f3');
    expectDeclaration(
      selectedSelector,
      'background',
      'var(--select, #cfe3f3)',
    );
  });

  it('resets and sizes the visibility control', () => {
    expectDeclaration('.layout-tree__visibility', 'border', '0');
    expectDeclaration('.layout-tree__visibility', 'width', '20px');
  });

  it('imports the stylesheet and removes the old inline row gap', () => {
    expect(tsx).toContain("import './LayoutTree.css'");
    expect(tsx).not.toContain('gap: 8');
  });

  it('contains no forbidden legacy colours or system-ui', () => {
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
    const normalizedCss = css.toLowerCase();

    for (const colour of forbiddenColours) {
      expect(normalizedCss).not.toContain(colour);
    }
    expect(normalizedCss).not.toContain('system-ui');
  });
});
