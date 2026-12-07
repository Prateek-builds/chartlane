// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';

const KEYWORDS = new Set(['IF', 'THEN', 'ELSE', 'ELSEIF', 'END', 'CASE', 'WHEN', 'AND', 'OR', 'NOT', 'IN', 'TRUE', 'FALSE', 'NULL', 'FIXED', 'INCLUDE', 'EXCLUDE']);

type Kind = 'comment' | 'string' | 'field' | 'number' | 'keyword' | 'function' | 'plain';

/** Split a formula into coloured pieces: comments grey, strings, [fields], numbers, keywords, functions. */
export function highlightFormula(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const push = (kind: Kind, value: string) => {
    if (!value) return;
    out.push(kind === 'plain' ? value : <span key={out.length} className={`calc-tok calc-tok-${kind}`}>{value}</span>);
  };
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|\[[^\]\n]*\]?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    push('plain', text.slice(cursor, match.index));
    const token = match[0];
    let kind: Kind = 'plain';
    if (token.startsWith('//') || token.startsWith('/*')) kind = 'comment';
    else if (token[0] === '"' || token[0] === "'") kind = 'string';
    else if (token[0] === '[') kind = 'field';
    else if (/^\d/.test(token)) kind = 'number';
    else if (KEYWORDS.has(token.toUpperCase())) kind = 'keyword';
    else if (text[match.index + token.length] === '(') kind = 'function';
    push(kind, token);
    cursor = match.index + token.length;
  }
  push('plain', text.slice(cursor));
  // a trailing newline would collapse in <pre>: keep the last line's height
  out.push('​');
  return out;
}
