// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

const css = readFileSync(path.join(__dirname, 'controls.css'), 'utf8');

describe('controls.css', () => {
  it('defines every shared control class in a selector', () => {
    const classSelectors = [
      'tb-btn',
      'tb-btn-primary',
      'tb-btn-icon',
      'tb-input',
      'tb-select',
      'tb-check',
      'tb-radio',
      'tb-menu',
      'tb-menu-item',
      'tb-check-mark',
      'tb-menu-sep',
      'tb-dialog',
      'tb-dialog-title',
      'tb-dialog-body',
      'tb-dialog-actions',
      'tb-card',
      'tb-card-title',
      'tb-shelf',
      'tb-pill',
      'tb-pill-discrete',
      'tb-pill-continuous',
      'tb-link',
      'tb-spinner',
      'tb-error',
    ];

    const selectorText = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\{[^{}]*\}/g, '');

    for (const className of classSelectors) {
      const selectorPattern = new RegExp(`\\.${className}(?![\\w-])`);
      expect(selectorText).toMatch(selectorPattern);
    }
  });

  it('defines the spinner keyframes', () => {
    expect(css).toContain('@keyframes tb-spin');
  });

  it('does not declare a system-ui font stack', () => {
    expect(css).not.toContain('system-ui');
  });

  it('only uses the permitted literal hex colours', () => {
    const allowedHexColours = new Set(['#ffffff', '#14506d']);
    const hexColours = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const disallowedHexColours = hexColours.filter(
      (colour) => !allowedHexColours.has(colour.toLowerCase()),
    );

    expect(disallowedHexColours).toEqual([]);
  });

  it('gives pills a 10px border radius', () => {
    const pillDeclarations = css.match(/\.tb-pill\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(pillDeclarations).toMatch(/border-radius\s*:\s*10px\s*;/);
  });
});
