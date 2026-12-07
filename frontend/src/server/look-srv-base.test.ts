// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(__dirname, 'styles/base.css'), 'utf8');

const rules = css
  .split('}')
  .map((rule) => rule.trim())
  .filter((rule) => rule.includes('{'))
  .map((rule) => {
    const openingBrace = rule.indexOf('{');

    return {
      selector: rule.slice(0, openingBrace).trim(),
      declarations: rule.slice(openingBrace + 1).trim(),
    };
  });

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);

  if (!rule) {
    throw new Error(`No rule found for exact selector: ${selector}`);
  }

  return rule.declarations;
}

function expectDeclaration(selector: string, property: string, value: string): void {
  const declarations = declarationBlock(selector)
    .split(';')
    .map((declaration) => declaration.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  expect(declarations).toContain(`${property}: ${value}`);
}

describe('server base stylesheet', () => {
  it('uses the required body typography and control dimensions', () => {
    expectDeclaration('body.srv-body', 'font-size', '12px');
    expectDeclaration('.srv-btn', 'min-height', '24px');
    expectDeclaration('.srv-btn', 'border-radius', '2px');
    expectDeclaration('.srv-input', 'height', '24px');
  });

  it('uses the server accent for primary buttons', () => {
    expect(declarationBlock('.srv-btn-primary')).toContain('#196085');
  });

  it('defines the updated server bar and accent variables', () => {
    const rootDeclarations = declarationBlock(':root');

    expect(rootDeclarations).toContain('--srv-bar: #2a5775');
    expect(rootDeclarations).toContain('--srv-accent: #196085');
  });

  it('contains no legacy colours or system-ui font references', () => {
    const normalizedCss = css.toLowerCase();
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
      expect(normalizedCss).not.toContain(colour);
    }

    expect(normalizedCss).not.toContain('system-ui');
  });
});
