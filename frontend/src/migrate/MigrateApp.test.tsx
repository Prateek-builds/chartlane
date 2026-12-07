// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MigrateApp } from './MigrateApp';

vi.mock('./MigrationDashboard', () => ({
  MigrationDashboard: () => <div data-testid="migration-dashboard" />,
}));

afterEach(cleanup);

describe('MigrateApp', () => {
  it('renders the page header and migration dashboard', () => {
    render(<MigrateApp />);

    expect(
      screen.getByRole('heading', { name: 'Server migration', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByTestId('migration-dashboard')).toBeTruthy();
  });
});
