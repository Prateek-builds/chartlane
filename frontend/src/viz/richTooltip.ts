// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/**
 * Tooltip text is written with <b>, <i> and <font color="#hex" size="14" family="Name"> around plain text; the
 * <Field> tokens have already been replaced by values. This turns it into HTML for the hover tooltip, escaping
 * everything else, so field values can never inject markup.
 */
const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const FAMILY = /^[\w \-,]{1,60}$/;

export function fontStyleFromAttrs(attrs: string): string {
  const style: string[] = [];
  const read = (name: string) => new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs)?.[1]?.trim();
  const color = read('color');
  const size = read('size');
  const family = read('family');
  if (color && HEX.test(color)) style.push(`color:${color}`);
  if (size && /^\d{1,3}(\.\d+)?$/.test(size)) style.push(`font-size:${size}px`);
  if (family && FAMILY.test(family)) style.push(`font-family:${family}`);
  return style.join(';');
}

export function hasRichTags(text: string): boolean {
  return /<\/?(b|i|font)\b[^<>]*>/i.test(text);
}

export function richTooltipHtml(text: string): string {
  const open: string[] = [];
  let html = '';
  let cursor = 0;
  const tag = /<(\/?)(b|i|font)\b([^<>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(text)) !== null) {
    html += escapeHtml(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const closing = match[1] === '/';
    const name = match[2]!.toLowerCase();
    if (!closing) {
      open.push(name);
      if (name === 'b') html += '<b>';
      else if (name === 'i') html += '<i>';
      else html += `<span style="${fontStyleFromAttrs(match[3] ?? '')}">`;
    } else {
      const at = open.lastIndexOf(name);
      if (at < 0) continue;
      // close anything opened inside it first so the markup stays balanced
      while (open.length > at) {
        const closed = open.pop()!;
        html += closed === 'font' ? '</span>' : `</${closed}>`;
      }
    }
  }
  html += escapeHtml(text.slice(cursor));
  while (open.length) {
    const closed = open.pop()!;
    html += closed === 'font' ? '</span>' : `</${closed}>`;
  }
  return html.replace(/\n/g, '<br>');
}
