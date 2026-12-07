// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomView } from '../types';

const api = vi.hoisted(() => ({
  customViews: vi.fn(),
  createCustomView: vi.fn(),
  updateCustomView: vi.fn(),
  deleteCustomView: vi.fn(),
}));
vi.mock('../serverApi', () => ({ serverApi: api }));

import { CustomViews } from './CustomViews';

const mine: CustomView = { id: 1, workbookId: 5, ownerId: 7, name: 'Mine', viewName: 'Sheet', state: {}, shared: false, isDefault: false, createdAt: '2026-01-01' };

beforeEach(() => {
  api.customViews.mockResolvedValue([mine]);
  api.createCustomView.mockResolvedValue(mine);
  api.updateCustomView.mockResolvedValue(mine);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show(extra: Partial<Parameters<typeof CustomViews>[0]> = {}) {
  render(<CustomViews workbookId={5} viewName="Sheet" getState={() => ({ a: 1 })} currentUserId={7} onApply={vi.fn()} {...extra} />);
}

describe('CustomViews: Make it my default and Make it visible to others', () => {
  it('uses Tableau wording for both options and creates with isDefault', async () => {
    const onChanged = vi.fn();
    show({ onChanged });
    await screen.findByTestId('custom-view-1');
    expect(screen.getByLabelText('Make it visible to others')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('custom-view-name'), { target: { value: 'New' } });
    fireEvent.click(screen.getByLabelText('Make it my default'));
    fireEvent.click(screen.getByTestId('custom-view-save'));
    await waitFor(() => expect(api.createCustomView).toHaveBeenCalledWith(5, { name: 'New', viewName: 'Sheet', state: { a: 1 }, shared: false, isDefault: true }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('toggles the default of an own view and marks the default', async () => {
    api.customViews.mockResolvedValueOnce([mine]).mockResolvedValue([{ ...mine, isDefault: true }]);
    const onChanged = vi.fn();
    show({ onChanged });
    fireEvent.click(await screen.findByTestId('custom-view-default-1'));
    await waitFor(() => expect(api.updateCustomView).toHaveBeenCalledWith(1, { isDefault: true }));
    expect(await screen.findByTestId('custom-view-is-default-1')).toHaveTextContent('Default');
    expect(screen.getByTestId('custom-view-default-1')).toHaveTextContent('Remove default');
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers no default button for views of other users', async () => {
    api.customViews.mockResolvedValue([{ ...mine, ownerId: 3, shared: true }]);
    show();
    await screen.findByTestId('custom-view-1');
    expect(screen.queryByTestId('custom-view-default-1')).not.toBeInTheDocument();
  });
});
