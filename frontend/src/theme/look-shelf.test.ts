// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(__dirname, '../components/Shelf.css'),
  'utf8',
);

interface Rule {
  selector: string;
  body: string;
}

const rules: Rule[] = css
  .split('}')
  .map((chunk) => {
    const openingBrace = chunk.indexOf('{');
    if (openingBrace === -1) return null;

    return {
      selector: chunk.slice(0, openingBrace).trim(),
      body: chunk.slice(openingBrace + 1).trim(),
    };
  })
  .filter((rule): rule is Rule => rule !== null);

function ruleFor(selector: string): Rule {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) throw new Error(`Missing CSS rule for ${selector}`);
  return rule;
}

function selectorList(rule: Rule): string[] {
  return rule.selector.split(',').map((selector) => selector.trim());
}

function declarations(selector: string): string[] {
  return ruleFor(selector)
    .body
    .split(';')
    .map((declaration) => declaration.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

function expectDeclaration(selector: string, property: string, value: string): void {
  expect(declarations(selector)).toContain(`${property}: ${value}`);
}

describe('Shelf.css look', () => {
  it('uses the required shelf sizing, radius, and neutral background', () => {
    expectDeclaration('.shelf', 'min-height', '28px');
    expectDeclaration('.shelf', 'border-radius', '0');

    const firstShelfRule = rules.find((rule) =>
      selectorList(rule).some(
        (selector) => selector === '.shelf' || selector === '.marks-slot',
      ),
    );

    expect(firstShelfRule).toBeDefined();
    expect(firstShelfRule?.body).toMatch(/background\s*:[^;]*#f5f5f5/i);
  });

  it('keeps the shelf label at its required minimum width', () => {
    expectDeclaration('.shelf-label', 'min-width', '70px');
  });

  it('uses the discrete-pill colour for the drag-over outline', () => {
    const dragOverRule = rules.find((rule) =>
      selectorList(rule).includes('.shelf.drag-over'),
    );

    expect(dragOverRule).toBeDefined();
    expect(dragOverRule?.body).toMatch(/outline\s*:[^;]*#4996b2/i);
    expect(dragOverRule?.body).toMatch(/outline-offset\s*:\s*-2px/i);
    expect(dragOverRule?.body).toMatch(/background\s*:[^;]*#f5f5f5/i);
  });

  it('does not set coloured borders on shelf pills', () => {
    expect(
      ruleFor('.shelf-pill[data-discrete="true"] .pill').body,
    ).not.toMatch(/border-color\s*:/i);
    expect(
      ruleFor('.shelf-pill[data-discrete="false"] .pill').body,
    ).not.toMatch(/border-color\s*:/i);
  });

  it('contains none of the forbidden legacy colours or system-ui', () => {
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
