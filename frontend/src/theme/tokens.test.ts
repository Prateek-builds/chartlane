// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TOKENS, cssVars, token } from './tokens';

const css = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8');

const normalise = (value: string): string => value.trim().replace(/\s+/g, ' ');

const declarations = new Map<string, string>();
const declarationPattern = /--([a-z0-9-]+)\s*:\s*([^;]+);/g;
let match: RegExpExecArray | null;
while ((match = declarationPattern.exec(css)) !== null) {
  declarations.set(match[1], normalise(match[2]));
}

const COLOUR_KEYS = [
  'bg-card',
  'bg-shelf',
  'bg-canvas',
  'border-card',
  'border-rule',
  'border-plot',
  'text-strong',
  'text-body',
  'text-muted',
  'text-disabled',
  'hover',
  'select',
  'accent-orange',
  'link',
  'bar-server',
  'pill-discrete',
  'pill-continuous',
  'pill-text',
  'danger',
  'ok',
  'grid-line',
  'zero-line',
  'mark-default',
  'null-color',
];

const PX_SIZE_KEYS = [
  'shelf-height',
  'pill-height',
  'control-height',
  'toolbar-height',
  'sidebar-width',
  'cards-width',
  'status-height',
  'tab-height',
  'card-gap',
  'radius-control',
];

describe('design tokens', () => {
  it('defines every token as a matching CSS custom property', () => {
    for (const [name, value] of Object.entries(TOKENS)) {
      expect(declarations.has(name)).toBe(true);
      expect(declarations.get(name)).toBe(normalise(value));
    }
  });

  it('defines the legacy compatibility variables and selectors', () => {
    const compatibility: Record<string, string> = {
      ink: '#333333',
      panel: '#fafafa',
      border: '#d4d4d4',
      accent: '#196085',
      'srv-bar': '#2a5775',
      'srv-radius': '2px',
    };

    for (const [name, value] of Object.entries(compatibility)) {
      expect(declarations.get(name)).toBe(value);
    }
    expect(css).toContain(':root:root');
    expect(css).toContain('body.srv-body');
  });

  it('uses six-digit lowercase hex colours and pixel sizes', () => {
    for (const name of COLOUR_KEYS) {
      expect(TOKENS[name]).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (const name of PX_SIZE_KEYS) {
      expect(TOKENS[name]).toMatch(/px$/);
    }
  });

  it('creates CSS variable references and declaration lines', () => {
    expect(token('font-ui')).toBe('var(--font-ui)');
    expect(cssVars()).toContain('--link: #196085;');
  });

  it('does not use system-ui in any token value', () => {
    for (const value of Object.values(TOKENS)) {
      expect(value).not.toContain('system-ui');
    }
  });
});
