// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../components/Pill.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  body: string;
}

interface CssDeclaration {
  property: string;
  value: string;
}

const rules = stylesheet.split('}').reduce<CssRule[]>((parsed, chunk) => {
  const openingBrace = chunk.indexOf('{');
  if (openingBrace !== -1) {
    parsed.push({
      selector: chunk.slice(0, openingBrace).trim(),
      body: chunk.slice(openingBrace + 1).trim(),
    });
  }
  return parsed;
}, []);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) {
    throw new Error(`Missing CSS rule for exact selector: ${selector}`);
  }
  return rule.body;
}

function declarations(selector: string): CssDeclaration[] {
  return declarationBlock(selector)
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const colon = entry.indexOf(':');
      if (colon === -1) {
        throw new Error(`Invalid declaration in ${selector}: ${entry}`);
      }
      return {
        property: entry.slice(0, colon).trim(),
        value: entry.slice(colon + 1).trim(),
      };
    });
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  expect(declarations(selector)).toContainEqual({ property, value });
}

function declarationValue(selector: string, property: string): string {
  const declaration = declarations(selector).find(
    (candidate) => candidate.property === property,
  );
  if (!declaration) {
    throw new Error(`Missing ${property} declaration for ${selector}`);
  }
  return declaration.value;
}

describe('Pill.css Tableau styling', () => {
  it('styles pills as fully rounded 20px pills with white text', () => {
    expectDeclaration('.pill', 'height', '20px');
    expectDeclaration('.pill', 'border-radius', '10px');
    expectDeclaration('.pill', 'color', '#ffffff');
  });

  it('uses the discrete and continuous pill colours', () => {
    expect(declarationValue('.pill-discrete', 'background')).toContain(
      '#4996b2',
    );
    expect(declarationValue('.pill-continuous', 'background')).toContain(
      '#00b180',
    );
  });

  it('styles the menu as a square dialog with the menu shadow', () => {
    expectDeclaration('.pill-menu', 'border-radius', '0');
    expect(declarationValue('.pill-menu', 'box-shadow')).toMatch(
      /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*(?:\.25|0\.25)\s*\)/,
    );
  });

  it('uses the selection colour for hovered menu items', () => {
    expect(
      declarationValue('.pill-menu-item:hover', 'background'),
    ).toContain('#cfe3f3');
  });

  it('uses the card border colour for menu separators', () => {
    expect(declarationValue('.pill-menu-separator', 'background')).toContain(
      '#d4d4d4',
    );
  });

  it('contains no forbidden legacy colours or system-ui', () => {
    const normalized = stylesheet.toLowerCase();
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
      expect(normalized).not.toContain(colour);
    }
    expect(normalized).not.toContain('system-ui');
  });
});
