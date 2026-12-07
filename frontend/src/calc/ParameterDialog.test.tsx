// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import type { Parameter } from '../types';
import { ParameterControl, ParameterDialog } from './ParameterDialog';

const addParameter = vi.fn();
const updateParameter = vi.fn();
const setParameterValue = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    addParameter,
    updateParameter,
    setParameterValue,
    parameterValues: {},
  });
});

afterEach(cleanup);

describe('ParameterDialog and ParameterControl', () => {
  it('creates a parameter with an editable value and alias list', () => {
    const onClose = vi.fn();
    render(<ParameterDialog open onClose={onClose} />);

    fireEvent.change(screen.getByTestId('param-name'), {
      target: { value: 'Region' },
    });
    fireEvent.change(screen.getByLabelText('Current value'), {
      target: { value: 'East' },
    });
    fireEvent.click(screen.getByLabelText('List'));
    fireEvent.click(screen.getByRole('button', { name: 'Add value' }));
    fireEvent.change(screen.getByLabelText('Value 1'), {
      target: { value: 'East' },
    });
    fireEvent.change(screen.getByLabelText('Alias 1'), {
      target: { value: 'Eastern' },
    });
    fireEvent.click(screen.getByTestId('param-ok'));

    expect(addParameter).toHaveBeenCalledWith({
      name: 'Region',
      type: 'string',
      value: 'East',
      allowed: {
        kind: 'list',
        list: [{ value: 'East', alias: 'Eastern' }],
      },
    });
    expect(updateParameter).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('updates an existing numeric range using the original name', () => {
    const initial: Parameter = {
      name: 'Threshold',
      type: 'integer',
      value: 2,
      allowed: { kind: 'range', min: 0, max: 10, step: 1 },
    };
    render(<ParameterDialog open initial={initial} onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId('param-name'), {
      target: { value: 'Limit' },
    });
    fireEvent.change(screen.getByLabelText('Current value'), {
      target: { value: '4' },
    });
    fireEvent.change(screen.getByLabelText('Minimum'), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText('Maximum'), {
      target: { value: '20' },
    });
    fireEvent.change(screen.getByLabelText('Step'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByTestId('param-ok'));

    expect(updateParameter).toHaveBeenCalledWith('Threshold', {
      name: 'Limit',
      type: 'integer',
      value: 4,
      allowed: { kind: 'range', min: 1, max: 20, step: 2 },
    });
    expect(addParameter).not.toHaveBeenCalled();
  });

  it('updates range values from both the number input and slider', () => {
    const parameter: Parameter = {
      name: 'Threshold',
      type: 'integer',
      value: 2,
      allowed: { kind: 'range', min: 0, max: 10, step: 1 },
    };
    render(<ParameterControl parameter={parameter} />);
    const control = screen.getByTestId('param-control');

    fireEvent.change(
      within(control).getByRole('spinbutton', { name: 'Threshold' }),
      { target: { value: '7' } },
    );
    expect(setParameterValue).toHaveBeenLastCalledWith('Threshold', 7);

    fireEvent.change(
      within(control).getByRole('slider', { name: 'Threshold slider' }),
      { target: { value: '8' } },
    );
    expect(setParameterValue).toHaveBeenLastCalledWith('Threshold', 8);
  });

  it('uses aliases in list controls and preserves numeric value types', () => {
    const parameter: Parameter = {
      name: 'Size',
      type: 'integer',
      value: 1,
      allowed: {
        kind: 'list',
        list: [
          { value: 1, alias: 'Small' },
          { value: 2, alias: 'Large' },
        ],
      },
    };
    render(<ParameterControl parameter={parameter} />);
    const select = within(screen.getByTestId('param-control')).getByRole(
      'combobox',
      { name: 'Size' },
    );

    expect(select.textContent).toContain('Small');
    expect(select.textContent).toContain('Large');
    fireEvent.change(select, { target: { value: '2' } });
    expect(setParameterValue).toHaveBeenCalledWith('Size', 2);
  });

  it('renders boolean parameters as checkboxes', () => {
    render(
      <ParameterControl
        parameter={{ name: 'Enabled', type: 'boolean', value: false }}
      />,
    );
    const checkbox = within(screen.getByTestId('param-control')).getByRole(
      'checkbox',
      { name: 'Enabled' },
    );

    fireEvent.click(checkbox);
    expect(setParameterValue).toHaveBeenCalledWith('Enabled', true);
  });
});
