// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from '../../dashboard/DashboardView';
import { useStore } from '../../store';
import type { Workbook } from '../../types';
import { serverApi } from '../serverApi';
import { RenderPage } from './RenderPage';

vi.mock('../../components/Canvas', () => ({
  Canvas: () => <div data-testid="canvas-stub" />,
}));

vi.mock('../../dashboard/DashboardView', () => ({
  DashboardView: vi.fn(() => <div data-testid="dashboard-view" />),
}));

vi.mock('../components/Toast', () => ({
  useToast: () => null,
}));

vi.mock('./CredentialsHost', () => ({
  CredentialsHost: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    getContent: vi.fn(),
  },
}));

const workbook: Workbook = {
  chartlane: '0.1',
  name: 'Embedded workbook',
  datasources: [],
  calcs: [],
  parameters: [
    {
      name: 'Top N',
      type: 'integer',
      value: 5,
    },
  ],
  sheets: {},
  dashboards: {
    Dashboard: {
      size: {
        mode: 'fixed',
        w: 800,
        h: 600,
      },
      zones: [],
      actions: [],
    },
  },
  order: ['Dashboard'],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RenderPage embedding', () => {
  it('applies known parameters, ignores unknown names, and forwards the device', async () => {
    vi.mocked(serverApi.getContent).mockResolvedValue(workbook);
    const setParameterValue = vi.spyOn(
      useStore.getState(),
      'setParameterValue',
    );

    render(
      <RenderPage
        workbookId={42}
        view="Dashboard"
        parameters={{
          'Top N': '12',
          'Not a workbook parameter': '99',
        }}
        device="phone"
      />,
    );

    await screen.findByTestId('dashboard-view');

    await waitFor(() => {
      expect(setParameterValue).toHaveBeenCalledWith('Top N', 12);
    });

    expect(setParameterValue).toHaveBeenCalledTimes(1);
    expect(
      setParameterValue.mock.calls.some(
        ([name]) => name === 'Not a workbook parameter',
      ),
    ).toBe(false);

    expect(vi.mocked(DashboardView)).toHaveBeenCalled();
    const dashboardProps = vi.mocked(DashboardView).mock.calls[0]?.[0];
    expect(dashboardProps).toEqual(
      expect.objectContaining({
        name: 'Dashboard',
        chrome: false,
        device: 'phone',
      }),
    );
  });
});
