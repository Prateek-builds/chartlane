// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { Join, JoinClause, JoinOperand } from './types';
import { VennIcon } from './VennIcon';

export interface JoinDialogProps {
  join: Join;
  leftName: string;
  rightName: string;
  leftFields: string[];
  rightFields: string[];
  onSave(join: Join): void;
  onDelete(): void;
  onClose(): void;
}

const JOIN_TYPE_OPTIONS: ReadonlyArray<{
  type: Join['type'];
  label: string;
}> = [
  { type: 'inner', label: 'Inner join' },
  { type: 'left', label: 'Left join' },
  { type: 'right', label: 'Right join' },
  { type: 'full', label: 'Full join' },
];

const OPERATORS: ReadonlyArray<JoinClause['op']> = [
  '=',
  '<',
  '>',
  '<=',
  '>=',
  '!=',
];

const NEW_CALC = '__join_calculation__';

function operandText(operand: JoinOperand): string {
  return typeof operand === 'string' ? operand : operand.formula;
}

function isEmpty(operand: JoinOperand): boolean {
  return operandText(operand).trim() === '';
}

/** One side of a join clause: a field of the table, or "Create Join Calculation…" (a formula over its fields). */
function OperandPicker({
  label,
  placeholder,
  fields,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  fields: string[];
  value: JoinOperand;
  onChange(value: JoinOperand): void;
}) {
  const [editing, setEditing] = useState(false);
  if (typeof value !== 'string' || editing) {
    const formula = operandText(value);
    return (
      <span className="ds-m-join-calc">
        <input
          className="ds-m-field-select"
          aria-label={label + ' calculation'}
          placeholder="[Field] expression"
          value={formula}
          autoFocus={editing}
          onChange={(event) => onChange({ formula: event.target.value })}
        />
        <button
          type="button"
          className="ds-m-remove-clause"
          aria-label={label + ' use a field'}
          title="Use a field instead"
          onClick={() => {
            setEditing(false);
            onChange('');
          }}
        >
          ×
        </button>
      </span>
    );
  }
  return (
    <select
      className="ds-m-field-select"
      aria-label={label}
      value={value}
      onChange={(event) => {
        if (event.target.value === NEW_CALC) {
          setEditing(true);
          onChange({ formula: '' });
          return;
        }
        onChange(event.target.value);
      }}
    >
      <option value="">{placeholder}</option>
      {fields.map((field, fieldIndex) => (
        <option key={`${field}-${fieldIndex}`} value={field}>
          {field}
        </option>
      ))}
      <option value={NEW_CALC}>Create Join Calculation…</option>
    </select>
  );
}

function cloneJoin(join: Join): Join {
  return {
    ...join,
    on: join.on.map((clause) => ({ ...clause })),
  };
}

export function JoinDialog({
  join,
  leftName,
  rightName,
  leftFields,
  rightFields,
  onSave,
  onDelete,
  onClose,
}: JoinDialogProps) {
  const [draft, setDraft] = useState<Join>(() => cloneJoin(join));
  const hasIncompleteClause = draft.on.some(
    (clause) => isEmpty(clause.left) || isEmpty(clause.right),
  );

  function selectType(type: Join['type']): void {
    setDraft((current) => ({ ...current, type }));
  }

  function updateClause(index: number, patch: Partial<JoinClause>): void {
    setDraft((current) => ({
      ...current,
      on: current.on.map((clause, clauseIndex) =>
        clauseIndex === index ? { ...clause, ...patch } : { ...clause },
      ),
    }));
  }

  function addClause(): void {
    setDraft((current) => ({
      ...current,
      on: [...current.on, { left: '', op: '=', right: '' }],
    }));
  }

  function removeClause(index: number): void {
    setDraft((current) => ({
      ...current,
      on: current.on.filter((_, clauseIndex) => clauseIndex !== index),
    }));
  }

  function save(): void {
    onSave(cloneJoin(draft));
  }

  return (
    <div className="ds-m-dialog-backdrop">
      <section
        className="ds-m-dialog ds-m-join-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-m-join-dialog-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="ds-m-dialog-header">
          <h2 id="ds-m-join-dialog-title" className="ds-m-dialog-title">
            Join
          </h2>
          <p className="ds-m-dialog-subtitle">
            {leftName} <span aria-hidden="true">→</span> {rightName}
          </p>
        </header>

        <div className="ds-m-dialog-body">
          <fieldset className="ds-m-join-types">
            <legend className="ds-m-section-title">Join type</legend>
            <div
              className="ds-m-join-type-options"
              role="radiogroup"
              aria-label="Join type"
            >
              {JOIN_TYPE_OPTIONS.map((option) => {
                const selected = draft.type === option.type;
                return (
                  <button
                    key={option.type}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={option.label}
                    data-testid={`join-type-${option.type}`}
                    className={`ds-m-join-type${
                      selected ? ' ds-m-is-selected' : ''
                    }`}
                    onClick={() => selectType(option.type)}
                  >
                    <VennIcon type={option.type} selected={selected} />
                    <span className="ds-m-join-type-label">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="ds-m-clauses">
            <legend className="ds-m-section-title">Join clauses</legend>
            {draft.on.length === 0 ? (
              <p className="ds-m-empty-message">
                No join clauses. Add a clause or save without one.
              </p>
            ) : (
              draft.on.map((clause, index) => (
                <div
                  className="ds-m-clause-row"
                  data-testid="join-clause"
                  key={index}
                >
                  <OperandPicker
                    label={`Clause ${index + 1} left field`}
                    placeholder={`Select ${leftName} field`}
                    fields={leftFields}
                    value={clause.left}
                    onChange={(left) => updateClause(index, { left })}
                  />

                  <select
                    className="ds-m-operator-select"
                    aria-label={`Clause ${index + 1} operator`}
                    value={clause.op}
                    onChange={(event) =>
                      updateClause(index, {
                        op: event.target.value as JoinClause['op'],
                      })
                    }
                  >
                    {OPERATORS.map((operator) => (
                      <option key={operator} value={operator}>
                        {operator}
                      </option>
                    ))}
                  </select>

                  <OperandPicker
                    label={`Clause ${index + 1} right field`}
                    placeholder={`Select ${rightName} field`}
                    fields={rightFields}
                    value={clause.right}
                    onChange={(right) => updateClause(index, { right })}
                  />

                  <button
                    type="button"
                    className="ds-m-remove-clause"
                    aria-label={`Remove clause ${index + 1}`}
                    onClick={() => removeClause(index)}
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
            <button
              type="button"
              className="ds-m-add-clause"
              onClick={addClause}
            >
              Add clause
            </button>
          </fieldset>
        </div>

        <footer className="ds-m-dialog-footer">
          <button
            type="button"
            className="ds-m-danger-button"
            onClick={onDelete}
          >
            Delete join
          </button>
          <div className="ds-m-dialog-actions">
            <button
              type="button"
              className="ds-m-secondary-button"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ds-m-primary-button"
              disabled={hasIncompleteClause}
              onClick={save}
            >
              OK
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default JoinDialog;
