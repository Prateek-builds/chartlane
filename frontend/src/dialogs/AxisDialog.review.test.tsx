// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * New dialog frontend/src/dialogs/AxisDialog.tsx, opened from a right-click on an axis (menu item "Edit Axis...").
 * Found on main 145c02d: the engine honours `axes` (range, reversed, scale) and the chart draws them, but the UI has no
 * way to set them (right-click on an axis does nothing; no 'Edit Axis' anywhere).
 * Props: { axisKey: string; value: AxisSpec; onApply(v: AxisSpec): void; onClose(): void }.
 * Controls (accessible names): radio "Automatic" / "Fixed" (range), spin "Fixed start" / "Fixed end",
 * checkbox "Reversed", select "Scale" (linear | log), text "Title", checkbox "Show header", checkbox "Zero line",
 * checkbox "Grid lines", button "Apply", button "Cancel". Apply calls onApply with the Sheet Spec v0.2 axes entry:
 * {range:'auto'|'fixed', min, max, reversed, scale, title, showHeader, zeroLine, gridLines}. */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AxisDialog } from './AxisDialog'

describe('AxisDialog', () => {
  it('sets a fixed range, log scale and reversed', () => {
    const onApply = vi.fn(); const onClose = vi.fn()
    render(<AxisDialog axisKey="columns" value={{ range: 'auto' } as any} onApply={onApply} onClose={onClose} />)
    fireEvent.click(screen.getByLabelText('Fixed'))
    fireEvent.change(screen.getByLabelText('Fixed start'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Fixed end'), { target: { value: '20000000' } })
    fireEvent.click(screen.getByLabelText('Reversed'))
    fireEvent.change(screen.getByLabelText('Scale'), { target: { value: 'log' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply.mock.calls[0][0]).toMatchObject({ range: 'fixed', min: 0, max: 20000000, reversed: true, scale: 'log' })
  })
  it('starts from the current value and Cancel applies nothing', () => {
    const onApply = vi.fn(); const onClose = vi.fn()
    render(<AxisDialog axisKey="rows" value={{ range: 'fixed', min: 5, max: 9, title: 'Profit' } as any} onApply={onApply} onClose={onClose} />)
    expect((screen.getByLabelText('Fixed start') as HTMLInputElement).value).toBe('5')
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Profit')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onApply).not.toHaveBeenCalled(); expect(onClose).toHaveBeenCalled()
  })
  it('hides the header and grid lines when unticked', () => {
    const onApply = vi.fn()
    render(<AxisDialog axisKey="columns" value={{ range: 'auto', showHeader: true, gridLines: true } as any} onApply={onApply} onClose={() => {}} />)
    fireEvent.click(screen.getByLabelText('Show header')); fireEvent.click(screen.getByLabelText('Grid lines'))
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onApply.mock.calls[0][0]).toMatchObject({ showHeader: false, gridLines: false })
  })
})
