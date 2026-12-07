// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionsDialog } from './ActionsDialog';
import type { ActionType2, DashAction2 } from './spec2';

const SHEETS = ['Sales', 'Details', 'Inventory'];
const PARAMETERS = ['Region', 'Category'];

function makeAction(overrides: Partial<DashAction2> = {}): DashAction2 {
  return {
    name: 'Filter 1',
    type: 'filter',
    source: ['Sales'],
    targets: ['Details'],
    on: 'select',
    clear: 'show_all',
    fields: [],
    ...overrides,
  };
}

interface SetupOptions {
  actions?: DashAction2[];
  sheets?: string[];
  parameters?: string[];
}

function setup(options: SetupOptions = {}) {
  const initialActions = options.actions ?? [];
  const sheets = options.sheets ?? SHEETS;
  const parameters = options.parameters ?? PARAMETERS;
  const onChange = vi.fn();
  const onClose = vi.fn();

  function Harness() {
    const [currentActions, setCurrentActions] = useState(initialActions);

    return (
      <ActionsDialog
        actions={currentActions}
        sheets={sheets}
        parameters={parameters}
        onChange={(nextActions) => {
          onChange(nextActions);
          setCurrentActions(nextActions);
        }}
        onClose={onClose}
      />
    );
  }

  render(<Harness />);

  return { onChange, onClose };
}

function lastEmittedActions(calls: unknown[][]): DashAction2[] {
  const lastCall = calls[calls.length - 1];

  if (!lastCall) {
    throw new Error('Expected onChange to have been called.');
  }

  return lastCall[0] as DashAction2[];
}

const ADD_CASES: Array<[ActionType2, string, DashAction2]> = [
  ['filter', 'Filter', makeAction()],
  [
    'highlight',
    'Highlight',
    makeAction({ name: 'Highlight 1', type: 'highlight' }),
  ],
  [
    'goto_sheet',
    'Go to sheet',
    makeAction({
      name: 'Go to sheet 1',
      type: 'goto_sheet',
      targets: ['Sales'],
    }),
  ],
  [
    'url',
    'URL',
    makeAction({
      name: 'URL 1',
      type: 'url',
      targets: [],
      url: '',
      targetMode: 'tab',
    }),
  ],
  [
    'parameter',
    'Parameter',
    makeAction({
      name: 'Parameter 1',
      type: 'parameter',
      param: 'Region',
    }),
  ],
  ['set', 'Set', makeAction({ name: 'Set 1', type: 'set', set: '' })],
];

afterEach(() => {
  cleanup();
});

describe('ActionsDialog', () => {
  it.each(ADD_CASES)(
    'adds a default %s action',
    (_type, label, expectedAction) => {
      const { onChange } = setup();

      fireEvent.click(
        screen.getByRole('button', { name: `Add ${label}` }),
      );

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(lastEmittedActions(onChange.mock.calls)).toEqual([
        expectedAction,
      ]);
      expect(
        (screen.getByLabelText('Name') as HTMLInputElement).value,
      ).toBe(expectedAction.name ?? '');
    },
  );

  it('edits the selected action name with a new actions array', () => {
    const action = makeAction();
    const initialActions = [action];
    const { onChange } = setup({ actions: initialActions });
    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;

    fireEvent.change(nameInput, {
      target: { value: 'Regional filter' },
    });

    const nextActions = lastEmittedActions(onChange.mock.calls);
    expect(nextActions).toEqual([
      { ...action, name: 'Regional filter' },
    ]);
    expect(nextActions).not.toBe(initialActions);
    expect(nextActions[0]).not.toBe(action);
    expect(action.name).toBe('Filter 1');
    expect(nameInput.value).toBe('Regional filter');
  });

  it('changes the action trigger', () => {
    const action = makeAction();
    const { onChange } = setup({ actions: [action] });
    const hoverRadio = screen.getByRole('radio', {
      name: 'Run on hover',
    }) as HTMLInputElement;

    fireEvent.click(hoverRadio);

    expect(lastEmittedActions(onChange.mock.calls)).toEqual([
      { ...action, on: 'hover' },
    ]);
    expect(hoverRadio.checked).toBe(true);
    expect(
      (
        screen.getByRole('radio', {
          name: 'Run on select',
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it('changes the clear rule', () => {
    const action = makeAction();
    const { onChange } = setup({ actions: [action] });
    const clearSelect = screen.getByLabelText(
      'Clearing the selection',
    ) as HTMLSelectElement;

    expect(clearSelect.value).toBe('show_all');
    expect(
      Array.from(clearSelect.options).map((option) => option.textContent),
    ).toEqual([
      'Show all values',
      'Leave the filter',
      'Exclude all values',
    ]);

    fireEvent.change(clearSelect, {
      target: { value: 'exclude' },
    });

    expect(lastEmittedActions(onChange.mock.calls)).toEqual([
      { ...action, clear: 'exclude' },
    ]);
    expect(clearSelect.value).toBe('exclude');
  });

  it('deletes an action and selects the remaining action', () => {
    const firstAction = makeAction();
    const secondAction = makeAction({
      name: 'Highlight 1',
      type: 'highlight',
    });
    const { onChange } = setup({
      actions: [firstAction, secondAction],
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete action Filter 1' }),
    );

    expect(lastEmittedActions(onChange.mock.calls)).toEqual([
      secondAction,
    ]);
    expect(
      screen.queryByRole('button', { name: 'Delete action Filter 1' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Delete action Highlight 1' }),
    ).not.toBeNull();
    expect(
      (screen.getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('Highlight 1');
  });

  it('shows and edits URL fields only for URL actions', () => {
    const filterAction = makeAction();
    const urlAction = makeAction({
      name: 'Website',
      type: 'url',
      targets: [],
      url: 'https://example.com',
      targetMode: 'tab',
    });
    const { onChange } = setup({
      actions: [filterAction, urlAction],
    });

    expect(screen.queryByLabelText('URL')).toBeNull();
    expect(screen.queryByLabelText('Open in')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Website' }));

    const urlInput = screen.getByLabelText('URL') as HTMLInputElement;
    const openInSelect = screen.getByLabelText(
      'Open in',
    ) as HTMLSelectElement;
    expect(urlInput.value).toBe('https://example.com');
    expect(openInSelect.value).toBe('tab');
    expect(screen.queryByLabelText('Clearing the selection')).toBeNull();

    fireEvent.change(urlInput, {
      target: { value: 'https://example.com/report' },
    });

    expect(lastEmittedActions(onChange.mock.calls)).toEqual([
      filterAction,
      { ...urlAction, url: 'https://example.com/report' },
    ]);

    fireEvent.change(openInSelect, {
      target: { value: 'popup' },
    });

    expect(lastEmittedActions(onChange.mock.calls)).toEqual([
      filterAction,
      {
        ...urlAction,
        url: 'https://example.com/report',
        targetMode: 'popup',
      },
    ]);
    expect(openInSelect.value).toBe('popup');

    fireEvent.click(screen.getByRole('button', { name: 'Filter 1' }));

    expect(screen.queryByLabelText('URL')).toBeNull();
    expect(screen.queryByLabelText('Open in')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('calls onClose with OK without changing the actions', () => {
    const { onChange, onClose } = setup({ actions: [makeAction()] });

    expect(
      screen.getByRole('dialog', { name: 'Actions' }),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});
