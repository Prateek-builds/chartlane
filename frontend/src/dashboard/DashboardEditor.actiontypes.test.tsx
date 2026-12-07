// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';

vi.mock('../dnd', () => ({ startDrag: vi.fn(), endDrag: vi.fn() }));
vi.mock('../components/Canvas', () => ({ Canvas: () => <div /> }));

beforeEach(() => {
  const workbook = emptyWorkbook('T');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  for (const name of ['S1', 'S2']) workbook.sheets[name] = { ...emptySheet('ds'), title: name };
  workbook.order = ['S1', 'S2'];
  workbook.parameters = [{ name: 'Top N', type: 'integer', value: 5 } as never];
  workbook.dashboards.Dash = {
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [{ id: 'root', type: 'container', direction: 'vertical', children: [], x: 0, y: 0, w: 800, h: 600, floating: false }],
    actions: [],
  } as unknown as DashboardSpec;
  useStore.setState({ workbook, activeTab: 'S1', past: [], future: [], saved: true });
});
afterEach(cleanup);

const actions = () => useStore.getState().workbook.dashboards.Dash.actions as unknown as Record<string, unknown>[];
const pick = (type: string) => fireEvent.change(screen.getByTestId('dash-action-type'), { target: { value: type } });

it('the inline Actions panel offers Go to URL, Go to Sheet, Change Parameter and Change Set Values', () => {
  render(<DashboardEditor name="Dash" />);
  fireEvent.click(screen.getByTestId('dash-actions-button'));
  const options = Array.from(screen.getByTestId('dash-action-type').querySelectorAll('option')).map((o) => o.textContent);
  expect(options).toEqual(['Filter', 'Highlight', 'Go to URL', 'Go to Sheet', 'Change Parameter', 'Change Set Values']);

  pick('url');
  expect((screen.getByTestId('dash-action-add') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByTestId('dash-action-target')).toBeNull();
  fireEvent.change(screen.getByTestId('dash-action-url'), { target: { value: 'https://x.test/?q=<Region>' } });
  fireEvent.click(screen.getByTestId('dash-action-add'));
  expect(actions()[0]).toMatchObject({ type: 'url', source: ['S1'], targets: [], url: 'https://x.test/?q=<Region>', targetMode: 'tab', on: 'select' });

  pick('goto_sheet');
  fireEvent.change(screen.getByTestId('dash-action-target'), { target: { value: 'S2' } });
  fireEvent.click(screen.getByTestId('dash-action-add'));
  expect(actions()[1]).toMatchObject({ type: 'goto_sheet', targets: ['S2'] });

  pick('parameter');
  fireEvent.click(screen.getByTestId('dash-action-add'));
  expect(actions()[2]).toMatchObject({ type: 'parameter', param: 'Top N', targets: [] });

  pick('set');
  fireEvent.change(screen.getByTestId('dash-action-set'), { target: { value: 'My Set' } });
  fireEvent.click(screen.getByTestId('dash-action-add'));
  expect(actions()[3]).toMatchObject({ type: 'set', set: 'My Set' });
  expect(screen.getByTestId('dash-action-3').textContent).toContain('Change Set Values');
});
