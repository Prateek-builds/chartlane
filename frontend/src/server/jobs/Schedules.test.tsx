// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleRow } from '../jobsTypes';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import { SchedulesPage } from './SchedulesPage';

vi.mock('../serverApi', () => ({
  serverApi: {
    schedules: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
  },
}));
vi.mock('../session', () => ({ useSession: vi.fn() }));
vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn(),
  useRoute: vi.fn(),
}));
vi.mock('../components/Toast', () => {
  const show = vi.fn();
  return { useToast: () => ({ show }) };
});
vi.mock('../components/Dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => (
    <div role="dialog">{children}</div>
  ),
}));
vi.mock('../components/ConfirmDialog', () => ({ ConfirmDialog: () => null }));

const baseSchedule: ScheduleRow = {
  id: 7,
  name: 'Weekday extract',
  frequency: 'weekly',
  timezone: 'UTC',
  timeOfDay: '06:30',
  minute: 0,
  intervalHours: 1,
  weekdays: [2, 0],
  dayOfMonth: 1,
  deadlineUtc: null,
  enabled: true,
  nextRunAt: null,
  lastRunAt: null,
  taskCount: 2,
};

function setAdmin(isAdmin: boolean): void {
  vi.mocked(useSession).mockReturnValue({
    me: { isAdmin },
  } as unknown as ReturnType<typeof useSession>);
}

beforeEach(() => {
  vi.resetAllMocks();
  setAdmin(true);
  vi.mocked(serverApi.schedules).mockResolvedValue([]);
  vi.mocked(serverApi.createSchedule).mockResolvedValue(baseSchedule);
});

describe('SchedulesPage', () => {
  it('lists schedules with a readable summary', async () => {
    vi.mocked(serverApi.schedules).mockResolvedValue([baseSchedule]);
    render(<SchedulesPage />);

    const row = await screen.findByTestId('schedule-row-7');
    expect(row).toHaveTextContent('Weekday extract');
    expect(row).toHaveTextContent('Weekly on Mon, Wed at 06:30');
  });

  it('creates a schedule with the form body', async () => {
    render(<SchedulesPage />);
    fireEvent.click(screen.getByTestId('schedule-add'));
    fireEvent.change(screen.getByTestId('schedule-name'), {
      target: { value: 'Nightly refresh' },
    });
    fireEvent.click(screen.getByTestId('schedule-save'));

    await waitFor(() =>
      expect(serverApi.createSchedule).toHaveBeenCalledWith({
        name: 'Nightly refresh',
        frequency: 'daily',
        timezone: 'UTC',
        timeOfDay: '09:00',
        minute: 0,
        intervalHours: 1,
        weekdays: null,
        dayOfMonth: 1,
        deadlineUtc: null,
      }),
    );
    expect(serverApi.updateSchedule).not.toHaveBeenCalled();
  });

  it('requires a weekday for weekly schedules', async () => {
    render(<SchedulesPage />);
    fireEvent.click(screen.getByTestId('schedule-add'));
    fireEvent.change(screen.getByTestId('schedule-name'), {
      target: { value: 'Weekly refresh' },
    });
    fireEvent.change(screen.getByTestId('schedule-frequency'), {
      target: { value: 'weekly' },
    });
    fireEvent.click(screen.getByTestId('schedule-save'));

    expect(
      await screen.findByText('Select at least one weekday.'),
    ).toBeInTheDocument();
    expect(serverApi.createSchedule).not.toHaveBeenCalled();
  });

  it('shows the access message to non-admins', () => {
    setAdmin(false);
    render(<SchedulesPage />);

    expect(screen.getByText('You do not have access')).toBeInTheDocument();
    expect(screen.queryByTestId('schedules-table')).not.toBeInTheDocument();
    expect(serverApi.schedules).not.toHaveBeenCalled();
  });
});
