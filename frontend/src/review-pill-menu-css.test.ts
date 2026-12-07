// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 145c02d: the pill menu (aggregation, discrete/continuous, format, quick table calc, remove) opens
 * inside .pill-host, but .columns-shelf and .rows-shelf have `overflow: hidden` (app.css) and are ~34px high, so
 * the 224x400px menu is clipped to a 1-2px line and cannot be used on Columns or Rows. Fix: let the menu escape
 * (overflow visible on the shelves and on every ancestor up to the workspace, or render the menu in a portal at
 * document.body with fixed position). This test checks the CSS side; a menu in a portal passes it too because the
 * shelves are then allowed to keep overflow hidden only if the menu element is not a descendant (see the 2nd test). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')
function rule(src: string, selector: string): string {
  const out: string[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) if (m[1].split(',').map((s) => s.trim()).includes(selector)) out.push(m[2])
  return out.join(';')
}
const clips = (body: string) => /overflow(-x|-y)?\s*:\s*(hidden|auto|scroll|clip)/.test(body)

describe('pill menu is not clipped by the shelves', () => {
  it('.columns-shelf and .rows-shelf do not clip', () => {
    const app = css('app.css')
    for (const sel of ['.columns-shelf', '.rows-shelf']) {
      expect(clips(rule(app, sel)), `${sel} in app.css clips its overflow`).toBe(false)
    }
  })
  it('the pill menu is either portalled or has no clipping ancestor rule', () => {
    const pill = readFileSync(resolve(__dirname, 'components/Pill.tsx'), 'utf8')
    const portalled = /createPortal\(/.test(pill)
    const shelfCss = css('components/Shelf.css')
    const hostClips = clips(rule(shelfCss, '.pill-host')) || clips(rule(shelfCss, '.shelf'))
    expect(portalled || !hostClips).toBe(true)
  })
})
