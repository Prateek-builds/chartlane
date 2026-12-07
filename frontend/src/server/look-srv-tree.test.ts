// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(path.join(__dirname, 'styles/tree.css'), 'utf8');

interface CssRule {
  selectors: string[];
  declarations: string;
}

function splitRules(source: string): CssRule[] {
  const rules: CssRule[] = [];

  for (const chunk of source.split('}')) {
    const openingBrace = chunk.indexOf('{');
    if (openingBrace === -1) continue;

    const selectorText = chunk.slice(0, openingBrace).trim();
    if (!selectorText) continue;

    rules.push({
      selectors: selectorText.split(',').map((selector) => selector.trim()),
      declarations: chunk.slice(openingBrace + 1).trim(),
    });
  }

  return rules;
}

const rules = splitRules(stylesheet);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selectors.includes(selector));
  if (!rule) throw new Error(`No declaration block found for ${selector}`);
  return rule.declarations;
}

function expectDeclaration(selector: string, property: string, value: string): void {
  const declarations = declarationBlock(selector)
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean);

  expect(declarations).toContain(`${property}: ${value}`);
}

describe('server project tree stylesheet', () => {
  it('uses a transparent, unpadded tree container', () => {
    expectDeclaration('.srv-project-tree', 'background', 'transparent');
    expectDeclaration('.srv-project-tree', 'padding', '0');
  });

  it('uses the specified selected and hover colours', () => {
    expect(declarationBlock('.srv-tree-node-selected')).toContain('#cfe3f3');
    expect(declarationBlock('.srv-tree-node:hover')).toContain('#e6e6e6');
  });

  it('renders counts without a pill background', () => {
    expectDeclaration('.srv-tree-count', 'background', 'transparent');
  });

  it('contains no legacy colours or system-ui font', () => {
    const normalized = stylesheet.toLowerCase();
    const forbiddenColours = [
      '#14202e',
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
    ];

    for (const colour of forbiddenColours) {
      expect(normalized).not.toContain(colour);
    }
    expect(normalized).not.toContain('system-ui');
  });
});
