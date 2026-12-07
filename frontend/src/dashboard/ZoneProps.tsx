// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Zone2 } from './spec2';
import { TextFormat } from './TextFormat';

interface ZonePropsProps {
  zone: Zone2;
  zones: Zone2[];
  sheets: string[];
  onChange: (patch: Partial<Zone2>) => void;
}

type FitValue = 'standard' | 'fit_width' | 'fit_height' | 'entire';
type ButtonAction = 'toggle' | 'sheet' | 'dashboard' | 'url' | 'none';

const DEFAULT_BACKGROUND = '#ffffff';
const DEFAULT_BORDER_COLOR = '#000000';

const FIT_OPTIONS: Array<{ value: FitValue; label: string }> = [
  { value: 'standard', label: 'Standard' },
  { value: 'fit_width', label: 'Fit width' },
  { value: 'fit_height', label: 'Fit height' },
  { value: 'entire', label: 'Entire view' },
];

function numberValue(value: string): number {
  if (value === '') {
    return 0;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function currentFit(zone: Zone2): FitValue {
  if (
    zone.fit === 'fit_width' ||
    zone.fit === 'fit_height' ||
    zone.fit === 'entire'
  ) {
    return zone.fit;
  }

  return 'standard';
}

function currentButtonAction(zone: Zone2): ButtonAction {
  if (zone.toggles !== undefined) {
    return 'toggle';
  }
  if (zone.target?.sheet !== undefined) {
    return 'sheet';
  }
  if (zone.target?.dashboard !== undefined) {
    return 'dashboard';
  }
  if (zone.target?.url !== undefined) {
    return 'url';
  }

  return 'none';
}

function FitSelect({
  zone,
  onChange,
}: {
  zone: Zone2;
  onChange: (patch: Partial<Zone2>) => void;
}) {
  return (
    <div>
      <label htmlFor="fit">Fit</label>
      <select
        id="fit"
        aria-label="Fit"
        value={currentFit(zone)}
        onChange={(event) =>
          onChange({ fit: event.currentTarget.value as FitValue })
        }
      >
        {FIT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ZoneProps({
  zone,
  zones,
  sheets,
  onChange,
}: ZonePropsProps) {
  const containers = zones.filter((candidate) => candidate.type === 'container');
  const buttonAction = currentButtonAction(zone);

  const changeButtonAction = (nextAction: ButtonAction) => {
    if (nextAction === 'none') {
      onChange({ target: undefined, toggles: undefined });
      return;
    }

    if (nextAction === 'toggle') {
      onChange({
        toggles: zone.toggles ?? '',
        target: undefined,
      });
      return;
    }

    onChange({
      target: {
        ...zone.target,
        sheet: nextAction === 'sheet' ? zone.target?.sheet ?? '' : undefined,
        dashboard:
          nextAction === 'dashboard' ? zone.target?.dashboard ?? '' : undefined,
        url: nextAction === 'url' ? zone.target?.url ?? '' : undefined,
      },
      toggles: undefined,
    });
  };

  const changeButtonTarget = (
    action: Exclude<ButtonAction, 'none'>,
    value: string,
  ) => {
    if (action === 'toggle') {
      onChange({ toggles: value, target: undefined });
      return;
    }

    onChange({
      target: {
        ...zone.target,
        sheet: action === 'sheet' ? value : undefined,
        dashboard: action === 'dashboard' ? value : undefined,
        url: action === 'url' ? value : undefined,
      },
      toggles: undefined,
    });
  };

  const bringToFront = () => {
    const orders = zones.map((candidate) => candidate.order ?? 0);
    const maxOrder = orders.length === 0 ? 0 : Math.max(...orders);
    onChange({ order: maxOrder + 1 });
  };

  const sendToBack = () => {
    const orders = zones.map((candidate) => candidate.order ?? 0);
    const minOrder = orders.length === 0 ? 0 : Math.min(...orders);
    onChange({ order: minOrder - 1 });
  };

  return (
    <div>
      <div>
        <label htmlFor="outerPadding">Outer padding</label>
        <input
          id="outerPadding"
          aria-label="Outer padding"
          type="number"
          min={0}
          value={zone.padding?.outer ?? 0}
          onChange={(event) =>
            onChange({
              padding: {
                ...zone.padding,
                outer: numberValue(event.currentTarget.value),
              },
            })
          }
        />
      </div>

      <div>
        <label htmlFor="innerPadding">Inner padding</label>
        <input
          id="innerPadding"
          aria-label="Inner padding"
          type="number"
          min={0}
          value={zone.padding?.inner ?? 0}
          onChange={(event) =>
            onChange({
              padding: {
                ...zone.padding,
                inner: numberValue(event.currentTarget.value),
              },
            })
          }
        />
      </div>

      <div>
        <label htmlFor="background">Background colour</label>
        <input
          id="background"
          aria-label="Background"
          type="color"
          value={zone.background || DEFAULT_BACKGROUND}
          onChange={(event) =>
            onChange({ background: event.currentTarget.value })
          }
        />
        <input
          id="noBackground"
          aria-label="No background"
          type="checkbox"
          checked={zone.background === null}
          onChange={(event) =>
            onChange({
              background: event.currentTarget.checked
                ? null
                : zone.background || DEFAULT_BACKGROUND,
            })
          }
        />
        <label htmlFor="noBackground">No background</label>
      </div>

      <fieldset>
        <legend>Border</legend>
        <input
          id="border"
          aria-label="Border"
          type="checkbox"
          checked={zone.border != null}
          onChange={(event) =>
            onChange({
              border: event.currentTarget.checked
                ? {
                    ...zone.border,
                    color: zone.border?.color || DEFAULT_BORDER_COLOR,
                    width: zone.border?.width ?? 1,
                    style: zone.border?.style ?? 'solid',
                  }
                : undefined,
            })
          }
        />
        <label htmlFor="border">Border</label>

        <div>
          <label htmlFor="borderColour">Border colour</label>
          <input
            id="borderColour"
            aria-label="Border colour"
            type="color"
            value={zone.border?.color || DEFAULT_BORDER_COLOR}
            onChange={(event) =>
              onChange({
                border: {
                  ...zone.border,
                  color: event.currentTarget.value,
                },
              })
            }
          />
        </div>

        <div>
          <label htmlFor="borderWidth">Border width</label>
          <input
            id="borderWidth"
            aria-label="Border width"
            type="number"
            min={0}
            value={zone.border?.width ?? 1}
            onChange={(event) =>
              onChange({
                border: {
                  ...zone.border,
                  width: numberValue(event.currentTarget.value),
                },
              })
            }
          />
        </div>

        <div>
          <label htmlFor="borderStyle">Border style</label>
          <select
            id="borderStyle"
            aria-label="Border style"
            value={zone.border?.style ?? 'solid'}
            onChange={(event) =>
              onChange({
                border: {
                  ...zone.border,
                  style: event.currentTarget.value as
                    | 'solid'
                    | 'dashed'
                    | 'dotted',
                },
              })
            }
          >
            <option value="solid">solid</option>
            <option value="dashed">dashed</option>
            <option value="dotted">dotted</option>
          </select>
        </div>
      </fieldset>

      <div>
        <input
          id="showTitle"
          aria-label="Show title"
          type="checkbox"
          checked={zone.showTitle !== false}
          onChange={(event) =>
            onChange({ showTitle: event.currentTarget.checked })
          }
        />
        <label htmlFor="showTitle">Show title</label>
      </div>

      <div>
        <input
          id="showCaption"
          aria-label="Show caption"
          type="checkbox"
          checked={zone.showCaption === true}
          onChange={(event) =>
            onChange({ showCaption: event.currentTarget.checked })
          }
        />
        <label htmlFor="showCaption">Show caption</label>
      </div>

      <div>
        <input
          id="visible"
          aria-label="Visible"
          type="checkbox"
          checked={zone.visible !== false}
          onChange={(event) =>
            onChange({ visible: event.currentTarget.checked })
          }
        />
        <label htmlFor="visible">Visible</label>
      </div>

      {zone.floating === true && (
        <>
          <fieldset>
            <legend>Floating</legend>
            <div>
              <label htmlFor="positionX">Position X</label>
              <input
                id="positionX"
                aria-label="Position X"
                type="number"
                min={0}
                step={1}
                value={zone.x ?? 0}
                onChange={(event) =>
                  onChange({ x: numberValue(event.currentTarget.value) })
                }
              />
            </div>

            <div>
              <label htmlFor="positionY">Position Y</label>
              <input
                id="positionY"
                aria-label="Position Y"
                type="number"
                min={0}
                step={1}
                value={zone.y ?? 0}
                onChange={(event) =>
                  onChange({ y: numberValue(event.currentTarget.value) })
                }
              />
            </div>

            <div>
              <label htmlFor="floatingWidth">Width</label>
              <input
                id="floatingWidth"
                aria-label="Width"
                type="number"
                min={1}
                step={1}
                value={zone.w ?? 1}
                onChange={(event) =>
                  onChange({ w: numberValue(event.currentTarget.value) })
                }
              />
            </div>

            <div>
              <label htmlFor="floatingHeight">Height</label>
              <input
                id="floatingHeight"
                aria-label="Height"
                type="number"
                min={1}
                step={1}
                value={zone.h ?? 1}
                onChange={(event) =>
                  onChange({ h: numberValue(event.currentTarget.value) })
                }
              />
            </div>
          </fieldset>

          <fieldset>
            <legend>Layer</legend>
            <button type="button" onClick={bringToFront}>
              Bring to front
            </button>
            <button type="button" onClick={sendToBack}>
              Send to back
            </button>
          </fieldset>
        </>
      )}

      {zone.type === 'sheet' && <FitSelect zone={zone} onChange={onChange} />}

      {zone.type === 'sheet' && (
        <div>
          <input
            id="useAsFilter"
            aria-label="Use as filter"
            type="checkbox"
            checked={zone.useAsFilter === true}
            onChange={(event) =>
              onChange({ useAsFilter: event.currentTarget.checked })
            }
          />
          <label htmlFor="useAsFilter">Use as filter</label>
        </div>
      )}

      {zone.type === 'container' && (
        <div>
          <input
            id="distribute"
            aria-label="Distribute evenly"
            type="checkbox"
            checked={zone.distribute === true}
            onChange={(event) =>
              onChange({ distribute: event.currentTarget.checked })
            }
          />
          <label htmlFor="distribute">Distribute evenly</label>
        </div>
      )}

      {zone.type === 'button' && (
        <fieldset>
          <legend>Button</legend>
          <div>
            <label htmlFor="buttonLabel">Button label</label>
            <input
              id="buttonLabel"
              aria-label="Button label"
              type="text"
              value={zone.label ?? ''}
              onChange={(event) =>
                onChange({ label: event.currentTarget.value })
              }
            />
          </div>

          <div>
            <label htmlFor="buttonAction">Action</label>
            <select
              id="buttonAction"
              aria-label="Action"
              value={buttonAction}
              onChange={(event) =>
                changeButtonAction(
                  event.currentTarget.value as ButtonAction,
                )
              }
            >
              <option value="toggle">Show/hide a container</option>
              <option value="sheet">Go to sheet</option>
              <option value="dashboard">Go to dashboard</option>
              <option value="url">Open URL</option>
              <option value="none">None</option>
            </select>
          </div>

          {buttonAction === 'toggle' && (
            <div>
              <label htmlFor="buttonContainer">Container</label>
              <select
                id="buttonContainer"
                aria-label="Container"
                value={zone.toggles ?? ''}
                onChange={(event) =>
                  changeButtonTarget('toggle', event.currentTarget.value)
                }
              >
                <option value="">Select a container</option>
                {zone.toggles &&
                  !containers.some(
                    (container) => container.id === zone.toggles,
                  ) && (
                    <option value={zone.toggles}>{zone.toggles}</option>
                  )}
                {containers.map((container) => (
                  <option key={container.id} value={container.id}>
                    {container.id}
                  </option>
                ))}
              </select>
            </div>
          )}

          {buttonAction === 'sheet' && (
            <div>
              <label htmlFor="buttonSheet">Sheet</label>
              <select
                id="buttonSheet"
                aria-label="Sheet"
                value={zone.target?.sheet ?? ''}
                onChange={(event) =>
                  changeButtonTarget('sheet', event.currentTarget.value)
                }
              >
                <option value="">Select a sheet</option>
                {zone.target?.sheet &&
                  !sheets.includes(zone.target.sheet) && (
                    <option value={zone.target.sheet}>
                      {zone.target.sheet}
                    </option>
                  )}
                {sheets.map((sheet) => (
                  <option key={sheet} value={sheet}>
                    {sheet}
                  </option>
                ))}
              </select>
            </div>
          )}

          {buttonAction === 'dashboard' && (
            <div>
              <label htmlFor="buttonDashboard">Dashboard</label>
              <input
                id="buttonDashboard"
                aria-label="Dashboard"
                type="text"
                value={zone.target?.dashboard ?? ''}
                onChange={(event) =>
                  changeButtonTarget('dashboard', event.currentTarget.value)
                }
              />
            </div>
          )}

          {buttonAction === 'url' && (
            <div>
              <label htmlFor="buttonUrl">URL</label>
              <input
                id="buttonUrl"
                aria-label="URL"
                type="text"
                value={zone.target?.url ?? ''}
                onChange={(event) =>
                  changeButtonTarget('url', event.currentTarget.value)
                }
              />
            </div>
          )}
        </fieldset>
      )}

      {zone.type === 'image' && (
        <fieldset>
          <legend>Image</legend>
          <div>
            <label htmlFor="imageUrl">Image URL</label>
            <input
              id="imageUrl"
              aria-label="Image URL"
              type="text"
              value={zone.src ?? ''}
              onChange={(event) =>
                onChange({ src: event.currentTarget.value })
              }
            />
          </div>
          <FitSelect zone={zone} onChange={onChange} />
          <div>
            <label htmlFor="imageLinkUrl">Link URL</label>
            <input
              id="imageLinkUrl"
              aria-label="Link URL"
              type="text"
              value={zone.target?.url ?? ''}
              onChange={(event) =>
                onChange({
                  target: {
                    ...zone.target,
                    url: event.currentTarget.value,
                  },
                })
              }
            />
          </div>
        </fieldset>
      )}

      {zone.type === 'web' && (
        <div>
          <label htmlFor="webUrl">URL</label>
          <input
            id="webUrl"
            aria-label="URL"
            type="text"
            value={zone.url ?? ''}
            onChange={(event) => onChange({ url: event.currentTarget.value })}
          />
        </div>
      )}

      {zone.type === 'text' && (
        <div>
          <label htmlFor="zoneText">Text</label>
          <textarea
            id="zoneText"
            aria-label="Text"
            rows={4}
            value={zone.text ?? ''}
            onChange={(event) => onChange({ text: event.currentTarget.value })}
          />
          <TextFormat zone={zone} onChange={onChange} />
        </div>
      )}
    </div>
  );
}
