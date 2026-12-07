// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import './model.css';

export type RelationshipOperator = '=' | '<' | '>' | '<=' | '>=' | '!=';

export interface RelationshipClause {
  left: string;
  op: RelationshipOperator;
  right: string;
}

// Structural form of the v0.4 relationship contract used by this dialog.
export interface Relationship {
  from: string;
  to: string;
  on: RelationshipClause[];
  cardinality?: {
    from: 'one' | 'many';
    to: 'one' | 'many';
  };
  integrity?: {
    from: 'all' | 'some';
    to: 'all' | 'some';
  };
}

type Clause = RelationshipClause;
type Operator = RelationshipOperator;
type CardinalityState = NonNullable<Relationship['cardinality']>;
type IntegrityState = NonNullable<Relationship['integrity']>;

const OPERATORS: readonly Operator[] = ['=', '<', '>', '<=', '>=', '!='];
const DEFAULT_OPERATOR: Operator = '=';
const DEFAULT_CARDINALITY: CardinalityState = { from: 'many', to: 'many' };
const DEFAULT_INTEGRITY: IntegrityState = { from: 'some', to: 'some' };

export interface RelationshipDialogProps {
  relationship: Relationship;
  fromName: string;
  toName: string;
  fromFields: string[];
  toFields: string[];
  onSave(relationship: Relationship): void;
  onDelete(): void;
  onClose(): void;
}

interface FieldSelectProps {
  value: string;
  fields: string[];
  label: string;
  testId: string;
  onChange(value: string): void;
}

function emptyClause(): Clause {
  return { left: '', op: DEFAULT_OPERATOR, right: '' };
}

function FieldSelect({
  value,
  fields,
  label,
  testId,
  onChange,
}: FieldSelectProps) {
  const options = value && !fields.includes(value) ? [value, ...fields] : fields;

  return (
    <select
      className="ds-m-field-select"
      aria-label={label}
      data-testid={testId}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">Select field</option>
      {options.map((field) => (
        <option key={field} value={field}>
          {field}
        </option>
      ))}
    </select>
  );
}

export function RelationshipDialog({
  relationship,
  fromName,
  toName,
  fromFields,
  toFields,
  onSave,
  onDelete,
  onClose,
}: RelationshipDialogProps) {
  const titleId = useId();
  const [clauses, setClauses] = useState<Clause[]>(() =>
    relationship.on.length === 0
      ? [emptyClause()]
      : relationship.on.map((clause: Clause) => ({ ...clause })),
  );
  const [cardinality, setCardinality] = useState<CardinalityState>(() => ({
    ...(relationship.cardinality ?? DEFAULT_CARDINALITY),
  }));
  const [integrity, setIntegrity] = useState<IntegrityState>(() => ({
    ...(relationship.integrity ?? DEFAULT_INTEGRITY),
  }));

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function updateClause(index: number, patch: Partial<Clause>): void {
    setClauses((current: Clause[]) =>
      current.map((clause: Clause, clauseIndex: number) =>
        clauseIndex === index ? { ...clause, ...patch } : clause,
      ),
    );
  }

  function addClause(): void {
    setClauses((current: Clause[]) => [...current, emptyClause()]);
  }

  function removeClause(index: number): void {
    setClauses((current: Clause[]) =>
      current.filter((_clause: Clause, clauseIndex: number) => clauseIndex !== index),
    );
  }

  const isValid =
    clauses.length > 0 &&
    clauses.every(
      (clause: Clause) =>
        clause.left.trim() !== '' && clause.right.trim() !== '',
    );

  function handleSave(): void {
    if (!isValid) {
      return;
    }

    onSave({
      ...relationship,
      on: clauses.map((clause: Clause) => ({ ...clause })),
      cardinality: { ...cardinality },
      integrity: { ...integrity },
    });
  }

  return (
    <div className="ds-m-dialog-backdrop">
      <section
        className="ds-m-dialog ds-m-relationship-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="ds-m-dialog-header">
          <h2 className="ds-m-dialog-title" id={titleId}>
            {`${fromName} -> ${toName}`}
          </h2>
          <button
            type="button"
            className="ds-m-dialog-close"
            aria-label="Close relationship dialog"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="ds-m-dialog-body">
          <section className="ds-m-dialog-section">
            <h3 className="ds-m-dialog-heading">Relationship clauses</h3>
            <div className="ds-m-clause-list">
              {clauses.map((clause: Clause, index: number) => (
                <div className="ds-m-clause-row" key={index}>
                  <FieldSelect
                    value={clause.left}
                    fields={fromFields}
                    label="Left field"
                    testId={`relationship-left-field-${index}`}
                    onChange={(value) => updateClause(index, { left: value })}
                  />
                  <select
                    className="ds-m-operator-select"
                    aria-label="Operator"
                    data-testid={`relationship-operator-${index}`}
                    value={clause.op}
                    onChange={(event) =>
                      updateClause(index, {
                        op: event.target.value as Operator,
                      })
                    }
                  >
                    {OPERATORS.map((operator) => (
                      <option key={operator} value={operator}>
                        {operator}
                      </option>
                    ))}
                  </select>
                  <FieldSelect
                    value={clause.right}
                    fields={toFields}
                    label="Right field"
                    testId={`relationship-right-field-${index}`}
                    onChange={(value) => updateClause(index, { right: value })}
                  />
                  <button
                    type="button"
                    className="ds-m-clause-remove"
                    aria-label={`Remove clause ${index + 1}`}
                    onClick={() => removeClause(index)}
                  >
                    Remove
                  </button>
                </div>
              ))}
              {clauses.length === 0 && (
                <p className="ds-m-dialog-empty">
                  No clauses. Add a clause to relate these tables.
                </p>
              )}
            </div>
            <button
              type="button"
              className="ds-m-button ds-m-add-clause"
              onClick={addClause}
            >
              Add clause
            </button>
          </section>

          <section className="ds-m-dialog-section">
            <h3 className="ds-m-dialog-heading">Performance Options</h3>
            <div className="ds-m-performance-grid">
              <fieldset className="ds-m-performance-group">
                <legend>Cardinality</legend>
                <label className="ds-m-performance-field">
                  <span>{fromName}</span>
                  <select
                    aria-label="From cardinality"
                    data-testid="relationship-cardinality-from"
                    value={cardinality.from}
                    onChange={(event) =>
                      setCardinality((current: CardinalityState) => ({
                        ...current,
                        from: event.target.value as CardinalityState['from'],
                      }))
                    }
                  >
                    <option value="many">Many</option>
                    <option value="one">One</option>
                  </select>
                </label>
                <label className="ds-m-performance-field">
                  <span>{toName}</span>
                  <select
                    aria-label="To cardinality"
                    data-testid="relationship-cardinality-to"
                    value={cardinality.to}
                    onChange={(event) =>
                      setCardinality((current: CardinalityState) => ({
                        ...current,
                        to: event.target.value as CardinalityState['to'],
                      }))
                    }
                  >
                    <option value="many">Many</option>
                    <option value="one">One</option>
                  </select>
                </label>
              </fieldset>

              <fieldset className="ds-m-performance-group">
                <legend>Referential Integrity</legend>
                <label className="ds-m-performance-field">
                  <span>{fromName}</span>
                  <select
                    aria-label="From referential integrity"
                    data-testid="relationship-integrity-from"
                    value={integrity.from}
                    onChange={(event) =>
                      setIntegrity((current: IntegrityState) => ({
                        ...current,
                        from: event.target.value as IntegrityState['from'],
                      }))
                    }
                  >
                    <option value="all">All records match</option>
                    <option value="some">Some records match</option>
                  </select>
                </label>
                <label className="ds-m-performance-field">
                  <span>{toName}</span>
                  <select
                    aria-label="To referential integrity"
                    data-testid="relationship-integrity-to"
                    value={integrity.to}
                    onChange={(event) =>
                      setIntegrity((current: IntegrityState) => ({
                        ...current,
                        to: event.target.value as IntegrityState['to'],
                      }))
                    }
                  >
                    <option value="all">All records match</option>
                    <option value="some">Some records match</option>
                  </select>
                </label>
              </fieldset>
            </div>
          </section>
        </div>

        <footer className="ds-m-dialog-footer">
          <button
            type="button"
            className="ds-m-button ds-m-button-danger"
            onClick={onDelete}
          >
            Delete
          </button>
          <div className="ds-m-dialog-actions">
            <button type="button" className="ds-m-button" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="ds-m-button ds-m-button-primary"
              disabled={!isValid}
              onClick={handleSave}
            >
              OK
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default RelationshipDialog;
