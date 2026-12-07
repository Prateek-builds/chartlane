// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { hasRichTags, richTooltipHtml } from './richTooltip';

describe('richTooltipHtml', () => {
  it('draws bold, italic and font tags and escapes everything else', () => {
    expect(richTooltipHtml('<b>Hi</b> <i>there</i>')).toBe('<b>Hi</b> <i>there</i>');
    expect(richTooltipHtml('<font color="#cc0000" size="18" family="Georgia">x</font>')).toBe(
      '<span style="color:#cc0000;font-size:18px;font-family:Georgia">x</span>',
    );
    expect(richTooltipHtml('<b>a</b><script>alert(1)</script>')).toBe('<b>a</b>&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('ignores unsafe attribute values and closes unbalanced tags', () => {
    expect(richTooltipHtml('<font color="red;background:url(x)">a</font>')).toBe('<span style="">a</span>');
    expect(richTooltipHtml('<b>open')).toBe('<b>open</b>');
    expect(richTooltipHtml('line1\nline2')).toBe('line1<br>line2');
  });
  it('knows when text has rich tags', () => {
    expect(hasRichTags('plain <Category>')).toBe(false);
    expect(hasRichTags('x <b>y</b>')).toBe(true);
  });
});
