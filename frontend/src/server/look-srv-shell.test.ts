// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, 'styles/shell.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  declarations: string;
}

const rules: CssRule[] = [];
const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
let match: RegExpExecArray | null;

while ((match = rulePattern.exec(stylesheet)) !== null) {
  const selector = (match[1] ?? '').trim();
  if (!selector.startsWith('@')) {
    rules.push({
      selector,
      declarations: match[2] ?? '',
    });
  }
}

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (rule === undefined) {
    throw new Error(`Missing stylesheet rule for ${selector}`);
  }
  return rule.declarations;
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  expect(declarationBlock(selector)).toContain(`${property}: ${value}`);
}

describe('server shell stylesheet', () => {
  it('uses the grid shell and sidebar navigation', () => {
    expectDeclaration('.srv-shell', 'grid-template-columns', '240px');
    expectDeclaration('.srv-shell-bar', 'display', 'contents');
    expectDeclaration('.srv-shell-nav', 'flex-direction', 'column');
    expect(declarationBlock('.srv-shell-nav')).toContain('#fafafa');
    expect(
      declarationBlock('.srv-shell-nav-link[aria-current="page"]'),
    ).toContain('#4996b2');
  });

  it('sizes the search controls and squares the user popup', () => {
    expectDeclaration('.srv-shell-search-input', 'width', '220px');
    expectDeclaration('.srv-shell-search-input', 'height', '24px');
    expectDeclaration('.srv-shell-user-popup', 'border-radius', '0');
  });

  it('removes the legacy colours and system font', () => {
    const normalizedStylesheet = stylesheet.toLowerCase();
    const forbiddenColours = [
      '#14202e',
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
      '#c7d1de',
    ];

    for (const colour of forbiddenColours) {
      expect(normalizedStylesheet).not.toContain(colour);
    }
    expect(normalizedStylesheet).not.toContain('system-ui');
  });
});
