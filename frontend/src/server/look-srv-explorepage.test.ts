// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, 'styles/explorepage.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  declarations: string;
}

function splitRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null = pattern.exec(source);

  while (match !== null) {
    rules.push({
      selector: match[1].trim(),
      declarations: match[2],
    });
    match = pattern.exec(source);
  }

  return rules;
}

const rules = splitRules(stylesheet);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);

  if (!rule) {
    throw new Error(`Missing an exact CSS rule for ${selector}`);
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

describe('Explore page Tableau Server styling', () => {
  it('uses the specified flat project-page layout', () => {
    expect(declarationBlock('.srv-explorepage-layout')).toContain(
      'minmax(200px, 240px)',
    );
    expectDeclaration('.srv-explorepage-layout', 'gap', '24px');
    expectDeclaration('.srv-explorepage-layout', 'max-width', 'none');
    expectDeclaration(
      '.srv-explorepage-layout',
      'padding',
      '16px 24px 32px',
    );

    expectDeclaration('.srv-explorepage-sidebar', 'border', '0');
    expectDeclaration('.srv-explorepage-sidebar', 'border-radius', '0');
    expectDeclaration('.srv-explorepage-sidebar', 'background', 'transparent');
    expectDeclaration('.srv-explorepage-sidebar', 'padding', '0');
    expectDeclaration('.srv-explorepage-sidebar', 'max-height', 'none');

    expectDeclaration('.srv-explorepage-header', 'border', '0');
    expectDeclaration(
      '.srv-explorepage-header',
      'background',
      'transparent',
    );
  });

  it('uses regular-weight titles and a breadcrumb-style kicker', () => {
    expectDeclaration('.srv-explorepage-title', 'font-weight', '400');
    expectDeclaration('.srv-explorepage-title', 'font-size', '22px');

    expectDeclaration('.srv-explorepage-kicker', 'text-transform', 'none');
    expectDeclaration('.srv-explorepage-kicker', 'letter-spacing', 'normal');
    expect(declarationBlock('.srv-explorepage-kicker')).toContain('#196085');
  });

  it('uses the specified active tab and outlined New button', () => {
    const activeTab = declarationBlock('.srv-explorepage-tab-active');
    expect(activeTab).toContain('border-bottom-color:');
    expect(activeTab).toContain('#333333');

    expect(declarationBlock('.srv-explorepage-new-project')).toContain(
      '#fafafa',
    );
    expectDeclaration('.srv-explorepage-new-project', 'height', '24px');
    expectDeclaration('.srv-explorepage-new-project', 'border-radius', '2px');
  });

  it('does not retain the legacy palette or system-ui font', () => {
    const source = stylesheet.toLowerCase();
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
      expect(source).not.toContain(colour);
    }

    expect(source).not.toContain('system-ui');
    expect(source).not.toContain('#2f6fed');
    expect(source).not.toMatch(
      /rgb\(27\s+36\s+48\s*\/\s*[\d.]+%\)/,
    );
  });
});
