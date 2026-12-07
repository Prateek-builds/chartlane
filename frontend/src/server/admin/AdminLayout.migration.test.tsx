// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminLayout } from './AdminLayout';
import { useSession } from '../session';

vi.mock('../session', () => ({ useSession: vi.fn() }));
vi.mock('../router', () => ({ routeHref: (name: string) => '#/' + name }));

function me(isAdmin: boolean) {
  vi.mocked(useSession).mockReturnValue({ me: { isAdmin, user: { serverAdmin: false } } } as never);
}

describe('AdminLayout migration link', () => {
  beforeEach(() => vi.mocked(useSession).mockReset());

  it('shows a Server migration link to /migrate for administrators', () => {
    me(true);
    render(<AdminLayout>content</AdminLayout>);
    expect(screen.getByTestId('admin-nav-migration')).toHaveAttribute('href', '/migrate');
  });

  it('hides it from everyone else', () => {
    me(false);
    render(<AdminLayout>content</AdminLayout>);
    expect(screen.queryByTestId('admin-nav-migration')).toBeNull();
  });
});
