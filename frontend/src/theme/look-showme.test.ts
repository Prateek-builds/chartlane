// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(
  path.join(__dirname, '../components/ShowMePanel.css'),
  'utf8',
);

const rules = stylesheet
  .split('}')
  .map((rule) => rule.trim())
  .filter((rule) => rule.includes('{'));

function declarationBlock(selector: string): string {
  const rule = rules.find(
    (candidate) =>
      candidate.slice(0, candidate.indexOf('{')).trim() === selector,
  );

  if (!rule) {
    throw new Error(`No rule found for exact selector: ${selector}`);
  }

  return rule.slice(rule.indexOf('{') + 1);
}

function expectDeclaration(selector: string, declaration: string): void {
  expect(declarationBlock(selector)).toContain(declaration);
}

describe('Chart Picker panel Tableau styling', () => {
  it('sizes the panel and uses the card background', () => {
    expectDeclaration('.showme-panel', 'width: 190px');
    expect(declarationBlock('.showme-panel')).toMatch(
      /background\s*:[^;]*#fafafa/,
    );
  });

  it('lays out chart tiles in three columns', () => {
    expect(declarationBlock('.showme-grid')).toContain('repeat(3');
  });

  it('marks recommendations with a 2px orange outline', () => {
    const block = declarationBlock('.showme-tile.is-recommended');
    expect(block).toContain('#ffa340');
    expect(block).toContain('2px');
  });

  it('dims disabled chart tiles', () => {
    expectDeclaration('.showme-tile:disabled', 'opacity: 0.35');
  });

  it('uses the discrete and continuous pill colours', () => {
    expect(declarationBlock('.showme-pill.is-discrete')).toContain('#4996b2');
    expect(declarationBlock('.showme-pill.is-continuous')).toContain('#00b180');
  });

  it('contains no legacy colours or system-ui font', () => {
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
