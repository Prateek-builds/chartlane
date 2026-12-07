// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../datasource/DataSourcePage.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  declarations: string;
}

function splitRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(source)) !== null) {
    rules.push({
      selector: match[1].trim(),
      declarations: match[2],
    });
  }

  return rules;
}

const rules = splitRules(stylesheet);

function declarationBlock(selector: string): string {
  const exactRule = rules.find((rule) => rule.selector === selector);
  const rule = exactRule ?? rules.find((candidate) =>
    candidate.selector
      .split(',')
      .map((part) => part.trim())
      .includes(selector),
  );

  if (!rule) {
    throw new Error(`No CSS rule found for ${selector}`);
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
    .map((declaration) => declaration.replace(/\s+/g, ' ').trim());

  expect(declarations).toContain(`${property}: ${value}`);
}

describe('data source page Tableau look', () => {
  it('uses the plain connect page and narrow stacked connect list', () => {
    expectDeclaration('.ds-page', 'background', '#ffffff');
    expectDeclaration('.ds-connect-pane', 'flex-direction', 'column');
    expectDeclaration('.ds-connect-pane', 'width', '260px');
    expectDeclaration('.ds-connect-section', 'border', '0');
    expectDeclaration(
      '.ds-connect-item',
      'color',
      'var(--link, #196085)',
    );
    expectDeclaration('.ds-connect-item', 'height', '24px');
  });

  it('uses the Tableau builder shelf, table pane, and primary action colours', () => {
    expect(declarationBlock('.ds-topbar')).toContain('#f5f5f5');
    expectDeclaration('.ds-tables-pane', 'width', '240px');
    expect(declarationBlock('.ds-button-primary')).toContain('#196085');
  });

  it('uses the dialog shadow specified by the look guide', () => {
    expect(declarationBlock('.ds-dialog')).toMatch(
      /box-shadow\s*:\s*[^;]*rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*(?:\.3|0\.3)\s*\)/,
    );
  });

  it('does not retain legacy colours or system-ui', () => {
    const source = stylesheet.toLowerCase();
    const forbiddenColours = [
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
      '#1f2937',
      '#64748b',
    ];

    for (const colour of forbiddenColours) {
      expect(source).not.toContain(colour);
    }

    expect(source).not.toContain('system-ui');
  });
});
