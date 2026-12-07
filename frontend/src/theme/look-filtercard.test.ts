// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../filters/FilterCard.css'),
  'utf8',
);

interface Rule {
  selectors: string[];
  body: string;
}

interface Declaration {
  property: string;
  value: string;
}

const rules: Rule[] = [];
const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
let ruleMatch: RegExpExecArray | null;

while ((ruleMatch = rulePattern.exec(css)) !== null) {
  rules.push({
    selectors: ruleMatch[1].split(',').map((selector) => selector.trim()),
    body: ruleMatch[2],
  });
}

function blocks(selector: string): string[] {
  const matchingBlocks = rules
    .filter((rule) => rule.selectors.includes(selector))
    .map((rule) => rule.body);

  if (matchingBlocks.length === 0) {
    throw new Error(`No declaration block found for selector: ${selector}`);
  }

  return matchingBlocks;
}

function parseDeclarations(body: string): Declaration[] {
  const declarations: Declaration[] = [];

  for (const statement of body.split(';')) {
    const colon = statement.indexOf(':');
    if (colon === -1) continue;

    const property = statement.slice(0, colon).trim();
    const value = statement.slice(colon + 1).trim();
    if (property && value) declarations.push({ property, value });
  }

  return declarations;
}

function declarations(selector: string): Map<string, string> {
  const merged = new Map<string, string>();

  for (const body of blocks(selector)) {
    for (const declaration of parseDeclarations(body)) {
      merged.set(declaration.property, declaration.value);
    }
  }

  return merged;
}

function declarationValues(selector: string, property: string): string[] {
  const values: string[] = [];

  for (const body of blocks(selector)) {
    for (const declaration of parseDeclarations(body)) {
      if (declaration.property === property) values.push(declaration.value);
    }
  }

  return values;
}

function expectDeclaration(
  selector: string,
  property: string,
  expectedValue: string,
): void {
  expect(declarations(selector).get(property)).toBe(expectedValue);
}

describe('Tableau filter card styling', () => {
  it('keeps filter cards narrow, full-width, and plain', () => {
    expectDeclaration('.filter-card', 'width', '100%');
    expectDeclaration('.filter-card', 'border-radius', '0');
    expect(declarationValues('.filter-card', 'box-shadow')).toEqual(['none']);
    expectDeclaration('.filter-cards', 'max-width', '220px');
  });

  it('uses a plain card title instead of a coloured pill', () => {
    const pill = declarations('.fc-pill');
    expect(['transparent', 'none']).toContain(pill.get('background'));
    expect(pill.get('border')).toBe('0');
  });

  it('styles readout boxes, the scrolling checklist, and the card menu', () => {
    const bounds = blocks('.fc-bounds input').join('\n');
    expect(bounds).toContain('#f7f8fc');
    expect(bounds).toContain('#747474');

    expectDeclaration('.fc-checklist', 'max-height', '200px');
    expect(blocks('.fc-dropdown').join('\n')).toContain('#bebebe');
  });

  it('contains no legacy colours or system-ui font', () => {
    const lowerCss = css.toLowerCase();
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
      expect(lowerCss).not.toContain(colour);
    }
    expect(lowerCss).not.toContain('system-ui');
  });
});
