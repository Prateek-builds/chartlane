// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(__dirname, '../components/Canvas.css'),
  'utf8',
);

interface ParsedRule {
  selector: string;
  declarations: string;
}

function splitRules(source: string): ParsedRule[] {
  const rules: ParsedRule[] = [];
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');

  function visit(block: string): void {
    let cursor = 0;

    while (cursor < block.length) {
      const open = block.indexOf('{', cursor);
      if (open === -1) return;

      const selector = block.slice(cursor, open).trim();
      let depth = 1;
      let close = open + 1;

      for (; close < block.length && depth > 0; close += 1) {
        if (block[close] === '{') depth += 1;
        if (block[close] === '}') depth -= 1;
      }

      if (depth !== 0) {
        throw new Error(`Unclosed CSS rule: ${selector}`);
      }

      const body = block.slice(open + 1, close - 1);
      if (selector.startsWith('@')) {
        visit(body);
      } else if (selector) {
        rules.push({ selector, declarations: body });
      }

      cursor = close;
    }
  }

  visit(withoutComments);
  return rules;
}

const rules = splitRules(css);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) throw new Error(`Missing CSS rule for ${selector}`);
  return rule.declarations;
}

function declarations(block: string): string[] {
  return block
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean);
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  expect(declarations(declarationBlock(selector))).toContain(
    `${property}: ${value}`,
  );
}

describe('Canvas Tableau look', () => {
  it('uses the light 20px sheet title treatment', () => {
    const title = declarationBlock('.chartlane-canvas__title');

    expectDeclaration('.chartlane-canvas__title', 'font-size', '20px');
    expect(title).toContain('#333333');
    expect(title).toContain('Arial');
  });

  it('does not give the header a visible bottom border', () => {
    const header = declarationBlock('.chartlane-canvas__header');
    const borderBottomPattern =
      /(?:^|;)\s*border-bottom\s*:\s*([^;]+)/g;

    expectDeclaration('.chartlane-canvas__header', 'border', '0');

    let match: RegExpExecArray | null;
    while ((match = borderBottomPattern.exec(header)) !== null) {
      expect(['none', '0']).toContain(match[1].trim());
    }
  });

  it('hides all legacy shimmer bars', () => {
    const shimmerRules = rules.filter((rule) =>
      rule.selector.includes('.chartlane-canvas__shimmer'),
    );

    expect(shimmerRules.length).toBeGreaterThan(0);
    expectDeclaration('.chartlane-canvas__shimmer', 'display', 'none');

    for (const rule of shimmerRules) {
      expect(declarations(rule.declarations)).toContain('display: none');
    }
  });

  it('uses the circular loading spinner', () => {
    expect(css).toContain('@keyframes chartlane-spin');
    expect(css).toContain('.chartlane-canvas__loading::before');
    expectDeclaration(
      '.chartlane-canvas__loading::before',
      'animation',
      'chartlane-spin 0.9s linear infinite',
    );

    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const spinnerRules = rules.filter(
      (rule) => rule.selector === '.chartlane-canvas__loading::before',
    );
    expect(
      spinnerRules.some((rule) =>
        declarations(rule.declarations).includes('animation-duration: 3s'),
      ),
    ).toBe(true);
  });

  it('uses the red top rule for errors', () => {
    expect(declarationBlock('.chartlane-canvas__error')).toContain('#b60a1c');
  });

  it('contains none of the legacy colours or system-ui', () => {
    const forbiddenColours = [
      '#1b2430',
      '#f4f6f9',
      '#d9dfe7',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
    ];
    const normalizedCss = css.toLowerCase();

    for (const colour of forbiddenColours) {
      expect(normalizedCss).not.toContain(colour);
    }
    expect(normalizedCss).not.toContain('system-ui');
  });
});
