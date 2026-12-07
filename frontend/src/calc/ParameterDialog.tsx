// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../store';
import { FormatDialog } from '../dialogs/FormatDialog';
import { formatWithSpec } from '../formatSpec';
import type {
  FormatSpec,
  Parameter,
  ParameterAllowed,
  ParameterType,
  ParameterValue,
} from '../types';
import './ParameterDialog.css';

type DraftListItem = { value: ParameterValue; alias: string };
type DraftAllowed =
  | { kind: 'all' }
  | { kind: 'list'; list: DraftListItem[] }
  | { kind: 'range'; min: string; max: string; step: string };

interface Draft {
  name: string;
  type: ParameterType;
  value: ParameterValue;
  allowed: DraftAllowed;
  format?: FormatSpec;
}

const parameterTypes: ParameterType[] = [
  'string',
  'integer',
  'real',
  'date',
  'boolean',
];

function defaultValue(type: ParameterType): ParameterValue {
  if (type === 'boolean') return false;
  if (type === 'integer' || type === 'real') return 0;
  return '';
}

function numericValue(value: ParameterValue, integer: boolean): number {
  const parsed = Number(value);
  const number = Number.isFinite(parsed) ? parsed : 0;
  return integer ? Math.trunc(number) : number;
}

function coerceValue(
  value: ParameterValue,
  type: ParameterType,
): ParameterValue {
  if (type === 'boolean') {
    return value === true || value === 'true' || value === '1' || value === 1;
  }
  if (type === 'integer') return numericValue(value, true);
  if (type === 'real') return numericValue(value, false);
  return String(value);
}

function supportsRange(type: ParameterType): boolean {
  return type === 'integer' || type === 'real' || type === 'date';
}

function inputType(type: ParameterType): 'text' | 'number' | 'date' {
  if (type === 'integer' || type === 'real') return 'number';
  if (type === 'date') return 'date';
  return 'text';
}

function makeDraft(initial?: Parameter): Draft {
  const type = initial?.type ?? 'string';
  const source = initial?.allowed;
  let allowed: DraftAllowed = { kind: 'all' };

  if (source?.kind === 'list') {
    allowed = {
      kind: 'list',
      list: source.list.map((item) => ({
        value: item.value,
        alias: item.alias ?? '',
      })),
    };
  } else if (source?.kind === 'range') {
    allowed = {
      kind: 'range',
      min: String(source.min),
      max: String(source.max),
      step: String(source.step ?? 1),
    };
  }

  return {
    name: initial?.name ?? '',
    type,
    value: initial?.value ?? defaultValue(type),
    allowed,
    format: initial?.format ? { ...initial.format } : undefined,
  };
}

function formatSummary(format: FormatSpec | undefined): string {
  if (!format) return 'Automatic';
  if (format.tableau) return format.tableau;
  if (format.number && format.number !== 'automatic') return format.number;
  if (format.date) return 'date';
  return 'Automatic';
}

function makeParameter(draft: Draft): Parameter {
  let allowed: ParameterAllowed;

  if (draft.allowed.kind === 'all') {
    allowed = { kind: 'all' };
  } else if (draft.allowed.kind === 'list') {
    allowed = {
      kind: 'list',
      list: draft.allowed.list.map((item) => {
        const alias = item.alias.trim();
        return {
          value: coerceValue(item.value, draft.type),
          alias: alias || null,
        };
      }),
    };
  } else {
    const numeric = draft.type === 'integer' || draft.type === 'real';
    const integer = draft.type === 'integer';
    const step = Number(draft.allowed.step);
    allowed = {
      kind: 'range',
      min: numeric
        ? numericValue(draft.allowed.min, integer)
        : draft.allowed.min,
      max: numeric
        ? numericValue(draft.allowed.max, integer)
        : draft.allowed.max,
      ...(Number.isFinite(step) && step > 0 ? { step } : {}),
    };
  }

  const parameter: Parameter = {
    name: draft.name.trim(),
    type: draft.type,
    value: coerceValue(draft.value, draft.type),
    allowed,
  };

  if (draft.format !== undefined) {
    parameter.format = { ...draft.format };
  }

  return parameter;
}

export function ParameterDialog({
  open,
  initial,
  onClose,
}: {
  open: boolean;
  initial?: Parameter;
  onClose: () => void;
}) {
  const addParameter = useStore((state) => state.addParameter);
  const updateParameter = useStore((state) => state.updateParameter);
  const [draft, setDraft] = useState<Draft>(() => makeDraft(initial));
  const [formatOpen, setFormatOpen] = useState(false);

  useEffect(() => {
    if (open) setDraft(makeDraft(initial));
    setFormatOpen(false);
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !formatOpen) onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose, formatOpen]);

  if (!open) return null;

  const changeType = (type: ParameterType) => {
    setDraft((current) => {
      let allowed = current.allowed;
      if (allowed.kind === 'list') {
        allowed = {
          kind: 'list',
          list: allowed.list.map((item) => ({
            ...item,
            value: coerceValue(item.value, type),
          })),
        };
      } else if (allowed.kind === 'range') {
        if (!supportsRange(type)) {
          allowed = { kind: 'all' };
        } else if ((type === 'date') !== (current.type === 'date')) {
          allowed = {
            kind: 'range',
            min: type === 'date' ? '' : '0',
            max: type === 'date' ? '' : '100',
            step: allowed.step,
          };
        }
      }
      return {
        ...current,
        type,
        value: coerceValue(current.value, type),
        allowed,
      };
    });
  };

  const chooseAllowed = (kind: ParameterAllowed['kind']) => {
    setDraft((current) => {
      if (kind === 'range' && !supportsRange(current.type)) return current;
      if (kind === 'all') return { ...current, allowed: { kind: 'all' } };
      if (kind === 'list') {
        return { ...current, allowed: { kind: 'list', list: [] } };
      }
      return {
        ...current,
        allowed: {
          kind: 'range',
          min: current.type === 'date' ? '' : '0',
          max: current.type === 'date' ? '' : '100',
          step: '1',
        },
      };
    });
  };

  const updateListItem = (
    index: number,
    patch: Partial<DraftListItem>,
  ) => {
    setDraft((current) => {
      if (current.allowed.kind !== 'list') return current;
      return {
        ...current,
        allowed: {
          kind: 'list',
          list: current.allowed.list.map((item, itemIndex) =>
            itemIndex === index ? { ...item, ...patch } : item,
          ),
        },
      };
    });
  };

  const updateRange = (field: 'min' | 'max' | 'step', value: string) => {
    setDraft((current) =>
      current.allowed.kind === 'range'
        ? {
            ...current,
            allowed: { ...current.allowed, [field]: value },
          }
        : current,
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    const parameter = makeParameter(draft);
    if (initial) updateParameter(initial.name, parameter);
    else addParameter(parameter);
    onClose();
  };

  return (
    <>
      <div
        className="param-overlay"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          className="param-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="param-dialog-title"
        >
          <header className="param-dialog__header">
            <h2 id="param-dialog-title">
              {initial ? 'Edit parameter' : 'Create parameter'}
            </h2>
            <button
              type="button"
              className="param-icon-button"
              aria-label="Close"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </header>

          <form className="param-form" onSubmit={submit}>
            <label className="param-field">
              <span>Name</span>
              <input
                data-testid="param-name"
                type="text"
                value={draft.name}
                placeholder="Parameter name"
                required
                autoFocus
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
              />
            </label>

            <label className="param-field">
              <span>Data type</span>
              <select
                value={draft.type}
                onChange={(event) =>
                  changeType(event.target.value as ParameterType)
                }
              >
                {parameterTypes.map((type) => (
                  <option key={type} value={type}>
                    {type[0].toUpperCase() + type.slice(1)}
                  </option>
                ))}
              </select>
            </label>

            <label className="param-field param-field--current">
              <span>Current value</span>
              {draft.type === 'boolean' ? (
                <input
                  type="checkbox"
                  checked={coerceValue(draft.value, 'boolean') === true}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      value: event.target.checked,
                    }))
                  }
                />
              ) : (
                <input
                  type={inputType(draft.type)}
                  value={String(draft.value)}
                  step={
                    draft.type === 'integer'
                      ? 1
                      : draft.type === 'real'
                        ? 'any'
                        : undefined
                  }
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      value: event.target.value,
                    }))
                  }
                />
              )}
            </label>

            <div className="param-field param-field--format">
              <span>Display format</span>
              <div className="param-format">
                <span data-testid="pd-format-summary">
                  {formatSummary(draft.format)}
                </span>
                <button
                  type="button"
                  className="param-button"
                  data-testid="pd-format"
                  onClick={() => setFormatOpen(true)}
                >
                  Format…
                </button>
              </div>
            </div>

            <fieldset className="param-allowed">
              <legend>Allowable values</legend>
              <div className="param-choices">
                {(['all', 'list', 'range'] as const).map((kind) => (
                  <label className="param-choice" key={kind}>
                    <input
                      type="radio"
                      name="parameter-allowed"
                      checked={draft.allowed.kind === kind}
                      disabled={kind === 'range' && !supportsRange(draft.type)}
                      onChange={() => chooseAllowed(kind)}
                    />
                    {kind === 'all' ? 'All' : kind === 'list' ? 'List' : 'Range'}
                  </label>
                ))}
              </div>
            </fieldset>

            {draft.allowed.kind === 'list' && (
              <div className="param-list">
                <table>
                  <thead>
                    <tr>
                      <th>Value</th>
                      <th>Alias</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.allowed.list.map((item, index) => (
                      <tr key={index}>
                        <td>
                          <input
                            aria-label={`Value ${index + 1}`}
                            type={inputType(draft.type)}
                            value={String(item.value)}
                            step={
                              draft.type === 'integer'
                                ? 1
                                : draft.type === 'real'
                                  ? 'any'
                                  : undefined
                            }
                            onChange={(event) =>
                              updateListItem(index, {
                                value: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td>
                          <input
                            aria-label={`Alias ${index + 1}`}
                            type="text"
                            value={item.alias}
                            onChange={(event) =>
                              updateListItem(index, {
                                alias: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="param-icon-button"
                            aria-label={`Remove value ${index + 1}`}
                            onClick={() =>
                              setDraft((current) =>
                                current.allowed.kind === 'list'
                                  ? {
                                      ...current,
                                      allowed: {
                                        kind: 'list',
                                        list: current.allowed.list.filter(
                                          (_, itemIndex) => itemIndex !== index,
                                        ),
                                      },
                                    }
                                  : current,
                              )
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button
                  type="button"
                  className="param-button param-list__add"
                  onClick={() =>
                    setDraft((current) =>
                      current.allowed.kind === 'list'
                        ? {
                            ...current,
                            allowed: {
                              kind: 'list',
                              list: [
                                ...current.allowed.list,
                                {
                                  value: defaultValue(current.type),
                                  alias: '',
                                },
                              ],
                            },
                          }
                        : current,
                    )
                  }
                >
                  <Plus size={14} /> Add value
                </button>
              </div>
            )}

            {draft.allowed.kind === 'range' && (
              <div className="param-range">
                {(['min', 'max', 'step'] as const).map((field) => (
                  <label className="param-field" key={field}>
                    <span>
                      {field === 'min'
                        ? 'Minimum'
                        : field === 'max'
                          ? 'Maximum'
                          : 'Step'}
                    </span>
                    <input
                      type={
                        field === 'step' || draft.type !== 'date'
                          ? 'number'
                          : 'date'
                      }
                      value={
                        draft.allowed.kind === 'range'
                          ? draft.allowed[field]
                          : ''
                      }
                      step={draft.type === 'real' ? 'any' : 1}
                      onChange={(event) =>
                        updateRange(field, event.target.value)
                      }
                    />
                  </label>
                ))}
              </div>
            )}

            <footer className="param-dialog__footer">
              <button
                type="button"
                className="param-button"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                data-testid="param-ok"
                type="submit"
                className="param-button param-button--primary"
                disabled={!draft.name.trim()}
              >
                OK
              </button>
            </footer>
          </form>
        </section>
      </div>

      {formatOpen && (
        <FormatDialog
          field={draft.name}
          isDate={draft.type === 'date'}
          sample={coerceValue(draft.value, draft.type)}
          value={draft.format ?? {}}
          onSave={(format) => {
            setDraft((current) => ({ ...current, format }));
            setFormatOpen(false);
          }}
          onClose={() => setFormatOpen(false)}
        />
      )}
    </>
  );
}

export function ParameterControl({ parameter }: { parameter: Parameter }) {
  const setParameterValue = useStore((state) => state.setParameterValue);
  const override = useStore(
    (state) => state.parameterValues?.[parameter.name],
  );
  const value: ParameterValue =
    typeof override === 'string' ||
    typeof override === 'number' ||
    typeof override === 'boolean'
      ? override
      : parameter.value;
  const allowed = parameter.allowed;
  const format = parameter.format;
  const commit = (next: ParameterValue) =>
    setParameterValue(
      parameter.name,
      coerceValue(next, parameter.type),
    );

  const displayValue = (next: ParameterValue): string =>
    format
      ? formatWithSpec(coerceValue(next, parameter.type), format)
      : String(next);

  const formattedReadout = (next: ParameterValue): ReactNode =>
    format ? (
      <span
        className="param-control__value param-control__readout"
        data-testid="param-control-value"
      >
        {displayValue(next)}
      </span>
    ) : null;

  let editor: ReactNode;

  if (parameter.type === 'boolean') {
    editor = (
      <>
        <input
          aria-label={parameter.name}
          type="checkbox"
          checked={coerceValue(value, 'boolean') === true}
          onChange={(event) => commit(event.target.checked)}
        />
        {formattedReadout(value)}
      </>
    );
  } else if (
    allowed?.kind === 'range' &&
    (parameter.type === 'integer' || parameter.type === 'real')
  ) {
    const parsedMin = Number(allowed.min);
    const parsedMax = Number(allowed.max);
    const min = Number.isFinite(parsedMin) ? parsedMin : 0;
    const max = Number.isFinite(parsedMax) ? parsedMax : 100;
    const step = allowed.step && allowed.step > 0 ? allowed.step : 1;
    const parsedValue = Number(value);
    const current = Number.isFinite(parsedValue) ? parsedValue : min;

    editor = (
      <>
        <input
          className="param-control__slider"
          aria-label={`${parameter.name} slider`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={current}
          onChange={(event) => commit(event.target.value)}
        />
        <input
          className="param-control__number"
          aria-label={parameter.name}
          type="number"
          min={min}
          max={max}
          step={step}
          value={current}
          onChange={(event) => commit(event.target.value)}
        />
        <output
          className="param-control__value"
          data-testid="param-control-value"
        >
          {displayValue(current)}
        </output>
      </>
    );
  } else if (allowed?.kind === 'list') {
    editor = (
      <select
        aria-label={parameter.name}
        value={String(value)}
        onChange={(event) => commit(event.target.value)}
      >
        {allowed.list.map((item, index) => (
          <option
            key={`${index}:${String(item.value)}`}
            value={String(item.value)}
          >
            {item.alias || displayValue(item.value)}
          </option>
        ))}
      </select>
    );
  } else if (allowed?.kind === 'range' && parameter.type === 'date') {
    editor = (
      <>
        <input
          aria-label={parameter.name}
          type="date"
          min={String(allowed.min)}
          max={String(allowed.max)}
          value={String(value)}
          onChange={(event) => commit(event.target.value)}
        />
        {formattedReadout(value)}
      </>
    );
  } else {
    editor = (
      <>
        <input
          aria-label={parameter.name}
          type={inputType(parameter.type)}
          value={String(value)}
          step={
            parameter.type === 'integer'
              ? 1
              : parameter.type === 'real'
                ? 'any'
                : undefined
          }
          onChange={(event) => commit(event.target.value)}
        />
        {formattedReadout(value)}
      </>
    );
  }

  return (
    <div className="param-control" data-testid="param-control">
      {editor}
    </div>
  );
}
