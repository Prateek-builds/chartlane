// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../components/DataPane.css'),
  'utf8',
);

interface Rule {
  selector: string;
  body: string;
}

const rules: Rule[] = [];
const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
let match: RegExpExecArray | null;

while ((match = rulePattern.exec(css)) !== null) {
  rules.push({
    selector: match[1].trim(),
    body: match[2],
  });
}

function ruleFor(selector: string): Rule | undefined {
  return rules.find((rule) => rule.selector === selector);
}

function declarationBlock(selector: string): string {
  const rule = ruleFor(selector);
  if (!rule) {
    throw new Error(`Missing CSS rule for selector: ${selector}`);
  }
  return rule.body;
}

function declarationInBlock(
  body: string,
  property: string,
): string | undefined {
  for (const statement of body.split(';')) {
    const colon = statement.indexOf(':');
    if (colon === -1) continue;

    if (statement.slice(0, colon).trim() === property) {
      return statement.slice(colon + 1).trim();
    }
  }

  return undefined;
}

function declaration(
  selector: string,
  property: string,
): string | undefined {
  return declarationInBlock(declarationBlock(selector), property);
}

describe('Data pane stylesheet', () => {
  it('sizes and colours the pane', () => {
    expect(declaration('.data-pane', 'width')).toBe('240px');
    expect(declaration('.data-pane', 'background')).toContain('#fafafa');
  });

  it('keeps field rows flat and colours only their icons', () => {
    expect(declaration('.dp-item', 'height')).toBe('20px');
    expect(declaration('.dp-item', 'border')).toBe('0');
    expect(declaration('.dp-item', 'border-radius')).toBe('0');

    const discreteRule = ruleFor('.dp-item.discrete');
    if (discreteRule) {
      const background = declarationInBlock(
        discreteRule.body,
        'background',
      );
      if (background !== undefined) {
        expect(background === 'transparent' || background === 'none').toBe(
          true,
        );
      }
    }

    expect(
      declaration('.dp-item.discrete .dp-icon', 'color'),
    ).toContain('#4996b2');
    expect(
      declaration('.dp-item.continuous .dp-icon', 'color'),
    ).toContain('#00b180');
  });

  it('uses the specified interaction colours and menu shape', () => {
    expect(declaration('.dp-field:hover', 'background')).toContain(
      '#e6e6e6',
    );
    expect(declaration('.dp-field.selected', 'background')).toContain(
      '#cfe3f3',
    );
    expect(declaration('.dp-menu', 'border-radius')).toBe('0');
  });

  it('contains no forbidden legacy colours or system UI fonts', () => {
    const source = css.toLowerCase();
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
      expect(source).not.toContain(colour);
    }
    expect(source).not.toContain('system-ui');
  });
});
