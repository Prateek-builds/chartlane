// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';
import { buildCondition, parseCondition } from './conditionFormula';
import type { ConditionAgg, ConditionOp } from './conditionFormula';

export interface ConditionEditorProps {
  measures: string[];
  value: string | null | undefined;
  onChange: (formula: string) => void;
}

interface EditorState {
  field: string;
  agg: ConditionAgg;
  op: ConditionOp;
  value: string;
  valueTo: string;
}

const AGGREGATIONS: ConditionAgg[] = [
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COUNT',
  'COUNTD',
  'MEDIAN',
];

const OPERATORS: ConditionOp[] = ['>', '>=', '<', '<=', '=', '<>', 'between'];

function stateFromValue(
  formula: string | null | undefined,
  defaultField: string,
): EditorState {
  const parsed = formula ? parseCondition(formula) : null;

  return {
    field: parsed?.field ?? defaultField,
    agg: parsed?.agg ?? 'SUM',
    op: parsed?.op ?? '>',
    value: parsed ? String(parsed.value) : '',
    valueTo:
      parsed?.op === 'between' && parsed.valueTo !== undefined
        ? String(parsed.valueTo)
        : '',
  };
}

function numberFromInput(input: string): number | null {
  if (input.trim() === '') {
    return null;
  }

  const value = Number(input);
  return Number.isFinite(value) ? value : null;
}

function formulaFromState(state: EditorState): string | null {
  if (!state.field) {
    return null;
  }

  const value = numberFromInput(state.value);
  if (value === null) {
    return null;
  }

  if (state.op === 'between') {
    const valueTo = numberFromInput(state.valueTo);
    if (valueTo === null) {
      return null;
    }

    return buildCondition({
      agg: state.agg,
      field: state.field,
      op: 'between',
      value,
      valueTo,
    });
  }

  return buildCondition({
    agg: state.agg,
    field: state.field,
    op: state.op,
    value,
  });
}

export function ConditionEditor({
  measures,
  value,
  onChange,
}: ConditionEditorProps) {
  const defaultField = measures.length > 0 ? measures[0] : '';
  const [state, setState] = React.useState<EditorState>(() =>
    stateFromValue(value, defaultField),
  );

  React.useEffect(() => {
    setState(stateFromValue(value, defaultField));
  }, [value, defaultField]);

  const update = (patch: Partial<EditorState>) => {
    const next = { ...state, ...patch };
    setState(next);

    const formula = formulaFromState(next);
    if (formula !== null) {
      onChange(formula);
    }
  };

  return (
    <div className="condition-editor">
      <label>
        <span>Field</span>
        <select
          data-testid="ce-field"
          value={state.field}
          onChange={(event) => update({ field: event.target.value })}
        >
          {measures.map((measure) => (
            <option key={measure} value={measure}>
              {measure}
            </option>
          ))}
        </select>
      </label>

      <label>
        <span>Aggregation</span>
        <select
          data-testid="ce-agg"
          value={state.agg}
          onChange={(event) =>
            update({ agg: event.target.value as ConditionAgg })
          }
        >
          {AGGREGATIONS.map((agg) => (
            <option key={agg} value={agg}>
              {agg}
            </option>
          ))}
        </select>
      </label>

      <label>
        <span>Operator</span>
        <select
          data-testid="ce-op"
          value={state.op}
          onChange={(event) =>
            update({ op: event.target.value as ConditionOp })
          }
        >
          {OPERATORS.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
      </label>

      <label>
        <span>Value</span>
        <input
          data-testid="ce-value"
          type="number"
          step="any"
          value={state.value}
          onChange={(event) => update({ value: event.target.value })}
        />
      </label>

      {state.op === 'between' && (
        <label>
          <span>To</span>
          <input
            data-testid="ce-to"
            type="number"
            step="any"
            value={state.valueTo}
            onChange={(event) => update({ valueTo: event.target.value })}
          />
        </label>
      )}
    </div>
  );
}

export default ConditionEditor;
