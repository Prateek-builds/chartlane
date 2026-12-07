// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listFunctions, validateCalc } from '../api';
import { useStore } from '../store';
import type { ChartLaneStore } from '../store';
import type {
  Calc,
  CalcValidation,
  FunctionInfo,
  Parameter,
} from '../types';
import { CalcEditor } from './CalcEditor';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    listFunctions: vi.fn(),
    validateCalc: vi.fn(),
  };
});

const listFunctionsMock = vi.mocked(listFunctions);
const validateCalcMock = vi.mocked(validateCalc);
const addCalc = vi.fn();
const updateCalc = vi.fn();
const deleteCalc = vi.fn();

const functionList: FunctionInfo[] = [
  {
    name: 'SUM',
    category: 'Aggregate',
    syntax: 'SUM(expression)',
    description: 'Adds a numeric expression.',
  },
  {
    name: 'YEAR',
    category: 'Date',
    syntax: 'YEAR(date)',
    description: 'Returns the year of a date.',
  },
];

const existingCalc: Calc = {
  datasource: 'ds1',
  name: 'Existing',
  formula: '1',
};

const parameters: Parameter[] = [
  { name: 'Rate', type: 'real', value: 0.1 },
];

const validResult: CalcValidation = {
  ok: true,
  type: 'real',
  role: 'measure',
  isAggregate: false,
  error: null,
};

function renderEditor(initial?: Calc) {
  const onClose = vi.fn();
  render(
    <CalcEditor
      open
      datasource="ds1"
      initial={initial}
      onClose={onClose}
    />,
  );
  return onClose;
}

beforeEach(() => {
  vi.clearAllMocks();
  listFunctionsMock.mockResolvedValue(functionList);
  validateCalcMock.mockResolvedValue(validResult);

  useStore.setState((state) => ({
    workbook: {
      ...state.workbook,
      calcs: [existingCalc],
      parameters,
    },
    addCalc: addCalc as unknown as ChartLaneStore['addCalc'],
    updateCalc: updateCalc as unknown as ChartLaneStore['updateCalc'],
    deleteCalc: deleteCalc as unknown as ChartLaneStore['deleteCalc'],
  }));
});

afterEach(() => {
  cleanup();
});

describe('CalcEditor', () => {
  it('loads, filters and inserts functions at the textarea cursor', async () => {
    renderEditor();

    const sum = await screen.findByTestId('fn-SUM');
    expect(screen.getByText('Aggregate')).toBeTruthy();
    fireEvent.mouseEnter(sum);
    expect(screen.getByText('Adds a numeric expression.')).toBeTruthy();

    const search = screen.getByLabelText('Search functions');
    fireEvent.change(search, { target: { value: 'date' } });
    expect(screen.queryByTestId('fn-SUM')).toBeNull();
    expect(screen.getByTestId('fn-YEAR')).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });

    const formula = screen.getByTestId('calc-formula') as HTMLTextAreaElement;
    fireEvent.change(formula, { target: { value: '1 + ' } });
    formula.selectionStart = 4;
    formula.selectionEnd = 4;
    fireEvent.click(screen.getByTestId('fn-SUM'));

    const expected = '1 + SUM(expression)';
    expect(formula.value).toBe(expected);
    await waitFor(() => {
      expect(formula.selectionStart).toBe(expected.length);
      expect(formula.selectionEnd).toBe(expected.length);
    });
  });

  it('validates with workbook context and adds a valid calculation', async () => {
    const onClose = renderEditor();
    fireEvent.change(screen.getByTestId('calc-name'), {
      target: { value: 'Profit' },
    });
    fireEvent.change(screen.getByTestId('calc-formula'), {
      target: { value: '[Sales] - [Cost]' },
    });

    expect(validateCalcMock).not.toHaveBeenCalled();
    expect(
      (screen.getByTestId('calc-ok') as HTMLButtonElement).disabled,
    ).toBe(true);

    await waitFor(() => {
      expect(validateCalcMock).toHaveBeenCalledWith({
        datasource: 'ds1',
        formula: '[Sales] - [Cost]',
        calcs: [existingCalc],
        parameters,
      });
      expect(screen.getByTestId('calc-status').textContent).toBe(
        'The calculation is valid.',
      );
    });

    const ok = screen.getByTestId('calc-ok') as HTMLButtonElement;
    expect(ok.disabled).toBe(false);
    fireEvent.click(ok);

    expect(addCalc).toHaveBeenCalledWith({
      datasource: 'ds1',
      name: 'Profit',
      formula: '[Sales] - [Cost]',
    });
    expect(updateCalc).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a positioned validation error and keeps OK disabled', async () => {
    validateCalcMock.mockResolvedValue({
      ok: false,
      type: null,
      role: null,
      isAggregate: false,
      error: { message: 'Unknown field [Missing]', pos: 8 },
    });

    renderEditor();
    fireEvent.change(screen.getByTestId('calc-name'), {
      target: { value: 'Broken' },
    });
    fireEvent.change(screen.getByTestId('calc-formula'), {
      target: { value: '[Missing]' },
    });

    await waitFor(() => {
      const status = screen.getByTestId('calc-status');
      expect(status.textContent).toContain('Unknown field [Missing]');
      expect(status.textContent).toContain('at position 8');
      expect(status.className).toContain('error');
    });
    expect(
      (screen.getByTestId('calc-ok') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('updates an existing calculation using its original name', async () => {
    const initial: Calc = {
      datasource: 'ds1',
      name: 'Profit',
      formula: '[Sales]',
    };
    useStore.setState((state) => ({ workbook: { ...state.workbook, calcs: [initial] } }));
    const onClose = renderEditor(initial);

    fireEvent.change(screen.getByTestId('calc-name'), {
      target: { value: 'Net Profit' },
    });
    fireEvent.change(screen.getByTestId('calc-formula'), {
      target: { value: '[Sales] - [Cost]' },
    });

    await waitFor(() => {
      expect(validateCalcMock).toHaveBeenCalledWith(
        expect.objectContaining({ formula: '[Sales] - [Cost]' }),
      );
      expect(screen.getByTestId('calc-status').textContent).toBe(
        'The calculation is valid.',
      );
    });

    fireEvent.click(screen.getByTestId('calc-ok'));
    expect(updateCalc).toHaveBeenCalledWith('ds1', 'Profit', {
      datasource: 'ds1',
      name: 'Net Profit',
      formula: '[Sales] - [Cost]',
    });
    expect(addCalc).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('deletes an existing calculation and closes the editor', () => {
    const initial: Calc = {
      datasource: 'ds1',
      name: 'Profit',
      formula: '[Sales] - [Cost]',
    };
    useStore.setState((state) => ({ workbook: { ...state.workbook, calcs: [initial] } }));
    const onClose = renderEditor(initial);

    fireEvent.click(screen.getByTestId('calc-delete'));
    expect(deleteCalc).toHaveBeenCalledWith('ds1', 'Profit');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('closing without saving', () => {
  it('Cancel and × call onClose with no argument (never the click event)', () => {
    const onClose = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0]).toEqual([]);
    const closeX = screen.queryByRole('button', { name: /^close$/i });
    if (closeX) {
      fireEvent.click(closeX);
      expect(onClose.mock.calls[1]).toEqual([]);
    }
  });
});

describe('a prefilled calculation that is not in the workbook yet (from the data source grid)', () => {
  it('opens as Create calculation, with the name and formula filled and no Delete button', () => {
    useStore.setState((state) => ({ workbook: { ...state.workbook, calcs: [] } }));
    renderEditor({ datasource: 'ds1', name: 'Region (calculation)', formula: '[Region]' });
    expect(screen.getByText('Create calculation')).toBeInTheDocument();
    expect(screen.queryByTestId('calc-delete')).toBeNull();
    expect((screen.getByDisplayValue('Region (calculation)') as HTMLInputElement).value).toBe('Region (calculation)');
  });
});
