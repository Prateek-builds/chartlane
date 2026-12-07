// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import type { ActionType2, DashAction2 } from './spec2';

export interface ActionsDialogProps {
  actions: DashAction2[];
  sheets: string[];
  parameters: string[];
  onChange: (actions: DashAction2[]) => void;
  onClose: () => void;
}

const ACTION_LABELS: Record<ActionType2, string> = {
  filter: 'Filter',
  highlight: 'Highlight',
  goto_sheet: 'Go to sheet',
  url: 'URL',
  parameter: 'Parameter',
  set: 'Set',
};

const ADD_ACTION_TYPES: ActionType2[] = [
  'filter',
  'highlight',
  'goto_sheet',
  'url',
  'parameter',
  'set',
];

const RUN_OPTIONS: Array<{ value: DashAction2['on']; label: string }> = [
  { value: 'hover', label: 'Hover' },
  { value: 'select', label: 'Select' },
  { value: 'menu', label: 'Menu' },
];

const CLEAR_OPTIONS: Array<{
  value: NonNullable<DashAction2['clear']>;
  label: string;
}> = [
  { value: 'show_all', label: 'Show all values' },
  { value: 'keep', label: 'Leave the filter' },
  { value: 'exclude', label: 'Exclude all values' },
];

const TARGET_MODE_OPTIONS: Array<{
  value: NonNullable<DashAction2['targetMode']>;
  label: string;
}> = [
  { value: 'tab', label: 'Tab' },
  { value: 'popup', label: 'Popup' },
];

function actionDisplayName(action: DashAction2, index: number): string {
  return (
    action.name?.trim() ||
    `Unnamed ${ACTION_LABELS[action.type]} ${index + 1}`
  );
}

function nextActionName(type: ActionType2, actions: DashAction2[]): string {
  const label = ACTION_LABELS[type];
  const existingNames = new Set(actions.map((action) => action.name));
  let number = 1;

  while (existingNames.has(`${label} ${number}`)) {
    number += 1;
  }

  return `${label} ${number}`;
}

function createDefaultAction(
  type: ActionType2,
  name: string,
  sheets: string[],
  parameters: string[],
): DashAction2 {
  const firstSheet = sheets[0];
  const secondSheet = sheets[1] ?? firstSheet;
  const base: DashAction2 = {
    name,
    type,
    source: firstSheet === undefined ? [] : [firstSheet],
    targets: secondSheet === undefined ? [] : [secondSheet],
    on: 'select',
    clear: 'show_all',
    fields: [],
  };

  if (type === 'url') {
    return {
      ...base,
      targets: [],
      url: '',
      targetMode: 'tab',
    };
  }

  if (type === 'goto_sheet') {
    return {
      ...base,
      targets: firstSheet === undefined ? [] : [firstSheet],
    };
  }

  if (type === 'parameter') {
    return {
      ...base,
      param: parameters[0] ?? '',
    };
  }

  if (type === 'set') {
    return {
      ...base,
      set: '',
    };
  }

  return base;
}

function parseFields(value: string): string[] {
  return value
    .split(',')
    .map((field) => field.trim())
    .filter((field) => field.length > 0);
}

export function ActionsDialog({
  actions,
  sheets,
  parameters,
  onChange,
  onClose,
}: ActionsDialogProps) {
  const dialogId = useId();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeSelectedIndex =
    actions.length === 0
      ? -1
      : Math.min(Math.max(selectedIndex, 0), actions.length - 1);
  const selectedAction =
    safeSelectedIndex >= 0 ? actions[safeSelectedIndex] : undefined;

  const updateSelectedAction = (patch: Partial<DashAction2>) => {
    if (safeSelectedIndex < 0) {
      return;
    }

    onChange(
      actions.map((action, index) =>
        index === safeSelectedIndex ? { ...action, ...patch } : action,
      ),
    );
  };

  const addAction = (type: ActionType2) => {
    const action = createDefaultAction(
      type,
      nextActionName(type, actions),
      sheets,
      parameters,
    );

    onChange([...actions, action]);
    setSelectedIndex(actions.length);
  };

  const deleteAction = (index: number) => {
    const nextActions = actions.filter((_, actionIndex) => actionIndex !== index);
    onChange(nextActions);

    if (nextActions.length === 0) {
      setSelectedIndex(0);
    } else if (index < safeSelectedIndex) {
      setSelectedIndex(safeSelectedIndex - 1);
    } else if (index === safeSelectedIndex) {
      setSelectedIndex(Math.min(index, nextActions.length - 1));
    } else {
      setSelectedIndex(safeSelectedIndex);
    }
  };

  const updateSheetMembership = (
    field: 'source' | 'targets',
    sheet: string,
    checked: boolean,
  ) => {
    if (!selectedAction) {
      return;
    }

    const currentSheets = selectedAction[field];
    const nextSheets = checked
      ? currentSheets.includes(sheet)
        ? currentSheets
        : [...currentSheets, sheet]
      : currentSheets.filter((currentSheet) => currentSheet !== sheet);

    if (field === 'source') {
      updateSelectedAction({ source: nextSheets });
    } else {
      updateSelectedAction({ targets: nextSheets });
    }
  };

  return (
    <div
      className="actions-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Actions"
    >
      <div className="actions-dialog__body">
        <aside className="actions-dialog__list" aria-label="Action list">
          {actions.length === 0 ? (
            <p>No actions yet.</p>
          ) : (
            <ul>
              {actions.map((action, index) => {
                const displayName = actionDisplayName(action, index);

                return (
                  <li key={`${action.type}-${index}`} data-action-type={action.type}>
                    <button
                      type="button"
                      aria-label={displayName}
                      aria-pressed={safeSelectedIndex === index}
                      onClick={() => setSelectedIndex(index)}
                    >
                      <span>{displayName}</span>{' '}
                      <span>{ACTION_LABELS[action.type]}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete action ${displayName}`}
                      onClick={() => deleteAction(index)}
                    >
                      Delete
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <fieldset className="actions-dialog__add">
            <legend>Add action</legend>
            {ADD_ACTION_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => addAction(type)}
              >
                Add {ACTION_LABELS[type]}
              </button>
            ))}
          </fieldset>
        </aside>

        <section className="actions-dialog__editor" aria-label="Action editor">
          {!selectedAction ? (
            <p>Add an action to edit its settings.</p>
          ) : (
            <>
              <div>
                <label htmlFor={`${dialogId}-name`}>Name</label>
                <input
                  id={`${dialogId}-name`}
                  type="text"
                  autoComplete="off"
                  value={selectedAction.name ?? ''}
                  onChange={(event) =>
                    updateSelectedAction({ name: event.currentTarget.value })
                  }
                />
              </div>

              <fieldset>
                <legend>Source sheets</legend>
                {sheets.length === 0 ? (
                  <p>No sheets available.</p>
                ) : (
                  sheets.map((sheet, index) => (
                    <label key={`${sheet}-${index}`}>
                      <input
                        type="checkbox"
                        checked={selectedAction.source.includes(sheet)}
                        onChange={(event) =>
                          updateSheetMembership(
                            'source',
                            sheet,
                            event.currentTarget.checked,
                          )
                        }
                      />
                      {sheet}
                    </label>
                  ))
                )}
              </fieldset>

              <fieldset>
                <legend>Target sheets</legend>
                {sheets.length === 0 ? (
                  <p>No sheets available.</p>
                ) : (
                  sheets.map((sheet, index) => (
                    <label key={`${sheet}-${index}`}>
                      <input
                        type="checkbox"
                        checked={selectedAction.targets.includes(sheet)}
                        onChange={(event) =>
                          updateSheetMembership(
                            'targets',
                            sheet,
                            event.currentTarget.checked,
                          )
                        }
                      />
                      {sheet}
                    </label>
                  ))
                )}
              </fieldset>

              <fieldset>
                <legend>Run action on</legend>
                {RUN_OPTIONS.map((option) => (
                  <label key={option.value}>
                    <input
                      type="radio"
                      name={`${dialogId}-run-on`}
                      value={option.value}
                      aria-label={`Run on ${option.value}`}
                      checked={selectedAction.on === option.value}
                      onChange={() => updateSelectedAction({ on: option.value })}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>

              {(selectedAction.type === 'filter' ||
                selectedAction.type === 'highlight') && (
                <div>
                  <label htmlFor={`${dialogId}-clear`}>
                    Clearing the selection
                  </label>
                  <select
                    id={`${dialogId}-clear`}
                    value={selectedAction.clear ?? 'show_all'}
                    onChange={(event) =>
                      updateSelectedAction({
                        clear: event.currentTarget
                          .value as NonNullable<DashAction2['clear']>,
                      })
                    }
                  >
                    {CLEAR_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor={`${dialogId}-fields`}>Fields</label>
                <input
                  id={`${dialogId}-fields`}
                  type="text"
                  autoComplete="off"
                  placeholder="All fields"
                  value={(selectedAction.fields ?? []).join(', ')}
                  onChange={(event) =>
                    updateSelectedAction({
                      fields: parseFields(event.currentTarget.value),
                    })
                  }
                />
                <small>Comma separated. Leave empty to use all fields.</small>
              </div>

              {selectedAction.type === 'url' && (
                <>
                  <div>
                    <label htmlFor={`${dialogId}-url`}>URL</label>
                    <input
                      id={`${dialogId}-url`}
                      type="url"
                      autoComplete="off"
                      value={selectedAction.url ?? ''}
                      onChange={(event) =>
                        updateSelectedAction({ url: event.currentTarget.value })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`${dialogId}-target-mode`}>Open in</label>
                    <select
                      id={`${dialogId}-target-mode`}
                      value={selectedAction.targetMode ?? 'tab'}
                      onChange={(event) =>
                        updateSelectedAction({
                          targetMode: event.currentTarget
                            .value as NonNullable<DashAction2['targetMode']>,
                        })
                      }
                    >
                      {TARGET_MODE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {selectedAction.type === 'goto_sheet' && (
                <div>
                  <label htmlFor={`${dialogId}-target-sheet`}>
                    Target sheet
                  </label>
                  <select
                    id={`${dialogId}-target-sheet`}
                    disabled={sheets.length === 0}
                    value={selectedAction.targets[0] || sheets[0] || ''}
                    onChange={(event) => {
                      const sheet = event.currentTarget.value;
                      updateSelectedAction({ targets: sheet ? [sheet] : [] });
                    }}
                  >
                    {sheets.length === 0 ? (
                      <option value="">No sheets available</option>
                    ) : (
                      sheets.map((sheet, index) => (
                        <option key={`${sheet}-${index}`} value={sheet}>
                          {sheet}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {selectedAction.type === 'parameter' && (
                <div>
                  <label htmlFor={`${dialogId}-parameter`}>Parameter</label>
                  <select
                    id={`${dialogId}-parameter`}
                    disabled={parameters.length === 0}
                    value={selectedAction.param || parameters[0] || ''}
                    onChange={(event) =>
                      updateSelectedAction({ param: event.currentTarget.value })
                    }
                  >
                    {parameters.length === 0 ? (
                      <option value="">No parameters available</option>
                    ) : (
                      parameters.map((parameter, index) => (
                        <option key={`${parameter}-${index}`} value={parameter}>
                          {parameter}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {selectedAction.type === 'set' && (
                <div>
                  <label htmlFor={`${dialogId}-set`}>Set</label>
                  <input
                    id={`${dialogId}-set`}
                    type="text"
                    autoComplete="off"
                    value={selectedAction.set ?? ''}
                    onChange={(event) =>
                      updateSelectedAction({ set: event.currentTarget.value })
                    }
                  />
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <footer className="actions-dialog__footer">
        <button type="button" onClick={onClose}>
          OK
        </button>
      </footer>
    </div>
  );
}

export default ActionsDialog;
