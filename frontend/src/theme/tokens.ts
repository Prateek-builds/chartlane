// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export const TOKENS: Record<string, string> = {
  'font-ui': 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  'font-chart': 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  'font-title': 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  'font-medium': 'Arial, sans-serif',
  'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  'font-size-base': '12px',

  'bg-card': '#fafafa',
  'bg-shelf': '#f5f5f5',
  'bg-canvas': '#ffffff',
  'border-card': '#d4d4d4',
  'border-rule': '#cbcbcb',
  'border-plot': '#bebebe',
  'text-strong': '#333333',
  'text-body': '#4b4848',
  'text-muted': '#666666',
  'text-disabled': '#c9c9c9',
  hover: '#e6e6e6',
  select: '#cfe3f3',
  'accent-orange': '#ffa340',
  link: '#196085',
  'bar-server': '#2a5775',
  'pill-discrete': '#4996b2',
  'pill-continuous': '#00b180',
  'pill-text': '#ffffff',
  danger: '#b60a1c',
  ok: '#309143',
  'grid-line': '#ececec',
  'zero-line': '#bebebe',
  'mark-default': '#4e79a7',
  'null-color': '#cccccc',

  'shelf-height': '28px',
  'pill-height': '20px',
  'control-height': '24px',
  'toolbar-height': '32px',
  'sidebar-width': '240px',
  'cards-width': '200px',
  'status-height': '22px',
  'tab-height': '26px',
  'card-gap': '6px',
  'radius-control': '2px',
  'shadow-menu': '0 2px 6px rgba(0,0,0,.25)',
  'shadow-dialog': '0 4px 14px rgba(0,0,0,.3)',
};

export function token(name: string): string {
  return `var(--${name})`;
}

export function cssVars(): string {
  return Object.entries(TOKENS)
    .map(([name, value]) => `--${name}: ${value};`)
    .join('\n');
}
