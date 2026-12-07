// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { ScheduleRow } from '../jobsTypes';
import { SubscribeDialog } from './SubscribeDialog';

vi.mock('../serverApi', () => ({ serverApi: { schedules: vi.fn(), createTask: vi.fn(), customViews: vi.fn() } }));
vi.mock('../components/Toast', () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock('../components/Dialog', () => ({
  Dialog: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
    <div role="dialog">
      {children}
      {footer}
    </div>
  ),
}));

const DEFAULTS = ['Hourly', 'Daily (6 am)', 'Weekly (Monday 6 am)', 'Weekday mornings'];

describe('Subscribe dialog with the default schedules every server starts with', () => {
  beforeEach(() => {
    vi.mocked(serverApi.customViews).mockResolvedValue([]);
  });

  it('lists the four default schedules and lets the user save', async () => {
    vi.mocked(serverApi.schedules).mockResolvedValue(
      DEFAULTS.map((name, index) => ({ id: index + 1, name, enabled: true }) as ScheduleRow),
    );
    render(<SubscribeDialog workbookId={1} views={[{ name: 'Overview', kind: 'sheet' }]} defaultView="Overview" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('subscribe-save')).toBeEnabled());
    const options = Array.from(screen.getByTestId('subscribe-schedule').querySelectorAll('option')).map((o) => o.textContent);
    for (const name of DEFAULTS) {
      expect(options.some((text) => text?.includes(name))).toBe(true);
    }
    expect(screen.queryByText(/No schedules yet/)).not.toBeInTheDocument();
  });
});
