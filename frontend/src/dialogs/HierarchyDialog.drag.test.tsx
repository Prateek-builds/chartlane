// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HierarchyDialog } from './HierarchyDialog';

afterEach(cleanup);

it('levels can be dragged into a new order', () => {
  const onSave = vi.fn();
  render(<HierarchyDialog dimensions={['A', 'B', 'C']} initial={{ name: 'H', levels: ['A', 'B', 'C'] }} onSave={onSave} onClose={vi.fn()} />);
  fireEvent.dragStart(screen.getByTestId('hier-level-0'));
  fireEvent.drop(screen.getByTestId('hier-level-2'));
  fireEvent.click(screen.getByRole('button', { name: /save|ok/i }));
  expect(onSave.mock.calls[0][0].levels).toEqual(['B', 'C', 'A']);
});
