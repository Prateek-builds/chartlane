// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../components/MarksCard.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  declarations: string;
}

function splitRules(source: string): CssRule[] {
  const rules: CssRule[] = [];

  for (const chunk of source.split('}')) {
    const openingBrace = chunk.indexOf('{');
    if (openingBrace < 0) continue;

    const selector = chunk.slice(0, openingBrace).trim();
    const declarations = chunk.slice(openingBrace + 1).trim();
    if (selector) rules.push({ selector, declarations });
  }

  return rules;
}

const rules = splitRules(stylesheet);

function findRule(selector: string): CssRule | undefined {
  return rules.find((rule) => rule.selector === selector);
}

function declarationBlock(selector: string): string {
  const rule = findRule(selector);
  if (!rule) throw new Error(`Missing exact selector: ${selector}`);
  return rule.declarations;
}

function expectDeclaration(selector: string, declaration: string): void {
  expect(declarationBlock(selector)).toContain(declaration);
}

describe('MarksCard.css marks styling', () => {
  it('uses the three-column marks grid and square neutral card', () => {
    expectDeclaration('.marks-grid', 'grid-template-columns: repeat(3');
    expectDeclaration('.marks-card', 'border-radius: 0');
    expect(declarationBlock('.marks-card')).toMatch(
      /background\s*:[^;]*#fafafa/,
    );
  });

  it('uses the warm neutral tile background on a marks slot or tile', () => {
    const slotDeclarations = [
      findRule('.marks-card .marks-slot-tile')?.declarations ?? '',
      findRule('.marks-card .marks-slot')?.declarations ?? '',
    ].join('\n');

    expect(slotDeclarations).toContain('#faf8f7');
  });
});

describe('MarksCard.css legend styling', () => {
  it('uses square 10px swatches and a 120px continuous gradient', () => {
    expectDeclaration('.legend-swatch', 'border-radius: 0');
    expectDeclaration('.legend-swatch', 'width: 10px');
    expectDeclaration('.legend-gradient', 'height: 120px');
  });

  it('uses the neutral card background for the legend panel', () => {
    expect(declarationBlock('.legend-panel')).toContain('#fafafa');
  });
});

describe('MarksCard.css legacy theme removal', () => {
  it('contains no forbidden legacy colours or system-ui font', () => {
    const forbiddenColours = [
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
