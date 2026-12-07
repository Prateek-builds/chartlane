// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, 'styles/explore.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  body: string;
}

const rules: CssRule[] = [];
const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
let ruleMatch = rulePattern.exec(stylesheet);

while (ruleMatch !== null) {
  const selector = ruleMatch[1];
  const body = ruleMatch[2];

  if (selector !== undefined && body !== undefined) {
    rules.push({ selector: selector.trim(), body: body.trim() });
  }

  ruleMatch = rulePattern.exec(stylesheet);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);

  if (rule === undefined) {
    throw new Error(`No rule found for exact selector: ${selector}`);
  }

  return rule.body;
}

function declarationValue(selector: string, property: string): string {
  const block = declarationBlock(selector);
  const propertyPattern = new RegExp(
    `(?:^|;)\\s*${escapeRegExp(property)}\\s*:\\s*([^;]+)`,
    'm',
  );
  const match = propertyPattern.exec(block);
  const value = match?.[1];

  if (value === undefined) {
    throw new Error(`No ${property} declaration found for ${selector}`);
  }

  return value.trim();
}

describe('Explore Tableau Server styling', () => {
  it('uses fixed-width content cards (216px, three per row at 1024px with the sidebars)', () => {
    // was 233px / 24px (Tableau): only two fit beside the two sidebars at 1024px (M20 sweep SV-03)
    expect(
      declarationValue('.srv-content-grid-cards', 'grid-template-columns'),
    ).toContain('repeat(auto-fill, 216px)');
    expect(declarationValue('.srv-content-grid-cards', 'gap')).toBe('18px 16px');
    expect(declarationValue('.srv-content-card', 'width')).toBe('216px');
    expect(declarationValue('.srv-content-card', 'border-radius')).toBe('0');
  });

  it('frames thumbnails with the stacked-page treatment', () => {
    expect(declarationValue('.srv-content-thumbnail', 'height')).toBe('150px');
    expect(declarationValue('.srv-content-thumbnail', 'box-shadow')).toContain(
      '#d4d4d4',
    );
  });

  it('uses single-line Tableau typography for content names', () => {
    expect(declarationValue('.srv-content-name', 'font-size')).toBe('12px');
    expect(declarationValue('.srv-content-name', 'color')).toContain('#333333');
  });

  it('uses the Tableau link colour for list open controls', () => {
    expect(declarationValue('.srv-content-open', 'color')).toContain('#196085');
  });

  it('contains no legacy colours or system-ui font references', () => {
    const lowerCaseStylesheet = stylesheet.toLowerCase();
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
      expect(lowerCaseStylesheet).not.toContain(colour);
    }

    expect(lowerCaseStylesheet).not.toContain('system-ui');
  });
});
