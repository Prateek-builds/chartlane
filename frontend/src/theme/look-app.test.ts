// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(__dirname, '../app.css'), 'utf8');

interface Rule {
  selector: string;
  declarations: string;
}

const ruleSource = css
  .replace(/^@import[^;]+;\r?$/gm, '')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const rules = ruleSource
  .split('}')
  .map((chunk): Rule | null => {
    const openingBrace = chunk.indexOf('{');
    if (openingBrace === -1) return null;

    return {
      selector: chunk.slice(0, openingBrace).trim(),
      declarations: chunk.slice(openingBrace + 1),
    };
  })
  .filter((rule): rule is Rule => rule !== null);

function declarationBlock(selector: string): string {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) throw new Error(`Missing declaration block for ${selector}`);
  return rule.declarations;
}

describe('app shell and workspace look', () => {
  it('loads the shared theme layers first', () => {
    expect(css.split(/\r?\n/).slice(0, 3)).toEqual([
      "@import './theme/tokens.css';",
      "@import './theme/controls.css';",
      "@import './theme/chart.css';",
    ]);
  });

  it('uses the desktop workspace column widths', () => {
    expect(declarationBlock('.workspace')).toContain(
      'grid-template-columns: 240px var(--cards-w, 200px)',
    );
  });

  it('makes the rows shelf a horizontal strip', () => {
    const declarations = declarationBlock('.rows-shelf');
    expect(declarations).toContain('flex: none;');
    expect(declarations).not.toContain('flex: 0 0 88px');
  });

  it('reserves the quick-filter column', () => {
    expect(declarationBlock('.quick-filters')).toContain('flex: 0 0 220px;');
  });

  it('collapses an empty legend', () => {
    expect(declarationBlock('.legend-wrap:empty')).toContain('display: none;');
  });

  it('removes the old palette and system font stack', () => {
    const forbidden = [
      '#f4f6f9',
      '#d9dfe7',
      '#1b2430',
      '#2f6fed',
      '#dbe7ff',
      '#d6f2e3',
      '#2fb57a',
      'system-ui',
    ];

    for (const value of forbidden) {
      expect(css).not.toContain(value);
    }
  });
});
