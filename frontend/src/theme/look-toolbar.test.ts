// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../components/Toolbar.css'),
  'utf8',
);

interface CssRule {
  selector: string;
  body: string;
}

const rules: CssRule[] = [];

for (const chunk of css.split('}')) {
  const openingBrace = chunk.indexOf('{');
  if (openingBrace === -1) continue;

  rules.push({
    selector: chunk.slice(0, openingBrace).trim(),
    body: chunk.slice(openingBrace + 1).trim(),
  });
}

function declarationBlock(selector: string): string {
  const matchingBodies = rules
    .filter((rule) =>
      rule.selector
        .split(',')
        .some((candidate) => candidate.trim() === selector),
    )
    .map((rule) => rule.body);

  expect(
    matchingBodies.length,
    `Expected an exact rule for selector "${selector}"`,
  ).toBeGreaterThan(0);

  return matchingBodies.join('\n');
}

function declarations(selector: string): Array<[string, string]> {
  const result: Array<[string, string]> = [];

  for (const entry of declarationBlock(selector).split(';')) {
    const colon = entry.indexOf(':');
    if (colon === -1) continue;

    result.push([
      entry.slice(0, colon).trim(),
      entry.slice(colon + 1).trim().replace(/\s+/g, ' '),
    ]);
  }

  return result;
}

function declaration(selector: string, property: string): string {
  const match = declarations(selector).find(([name]) => name === property);

  expect(
    match,
    `Expected "${selector}" to declare "${property}"`,
  ).toBeDefined();

  return match?.[1] ?? '';
}

function expectDeclaration(
  selector: string,
  property: string,
  value: string,
): void {
  expect(declarations(selector)).toContainEqual([property, value]);
}

describe('Toolbar.css Tableau styling', () => {
  it('uses a 32px toolbar with the neutral shelf background', () => {
    const toolbarDeclarations = declarations('.chartlane-toolbar');

    expect(
      toolbarDeclarations.some(
        ([property, value]) =>
          (property === 'height' || property === 'min-height') &&
          value === '32px',
      ),
    ).toBe(true);
    expect(declaration('.chartlane-toolbar', 'background')).toContain('#f5f5f5');
  });

  it('uses the neutral hover colour for tool buttons', () => {
    expect(
      declaration('.chartlane-tool-button:hover:not(:disabled)', 'background'),
    ).toContain('#e6e6e6');
  });

  it('uses a white active sheet tab without the legacy blue colour', () => {
    expect(
      declaration('.chartlane-sheet-tab.is-active', 'background'),
    ).toContain('#ffffff');
    expect(declarationBlock('.chartlane-sheet-tab.is-active')).not.toContain(
      '#2f6fed',
    );
  });

  it('uses a 26px sheet-tab strip', () => {
    expect(declarationBlock('.chartlane-sheet-tabs')).toContain('26px');
  });

  it('removes the context menu border radius', () => {
    expectDeclaration('.chartlane-tab-context', 'border-radius', '0');
  });

  it('contains no legacy colours or system-ui font', () => {
    const normalizedCss = css.toLowerCase();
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
      expect(normalizedCss).not.toContain(colour);
    }

    expect(normalizedCss).not.toContain('system-ui');
  });
});
