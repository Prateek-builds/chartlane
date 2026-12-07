// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Filter, GripVertical, Trash2 } from 'lucide-react';
import type { Zone2 } from './spec2';
import './ZoneToolbar.css';

type Patch = Partial<Zone2> & { ignoreActions?: boolean };

const FITS: { value: NonNullable<Zone2['fit']>; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'entire', label: 'Entire View' },
  { value: 'fit_width', label: 'Fit Width' },
  { value: 'fit_height', label: 'Fit Height' },
];

export interface ZoneMenuExtra {
  filters: { name: string; checked: boolean }[];
  legends: { name: string; checked: boolean }[];
  parameters: { name: string; checked: boolean }[];
  onFilter: (name: string) => void;
  onLegend: (name: string) => void;
  onParameter: (name: string) => void;
}

/** Tableau's zone hover toolbar: drag handle, Use as Filter funnel, a ▾ menu and remove. */
export function ZoneToolbar({
  zone,
  onPatch,
  onRemove,
  extra,
  onGripPointerDown,
  onAddShowHide,
}: {
  zone: Zone2;
  onPatch: (patch: Patch) => void;
  onRemove: () => void;
  extra?: ZoneMenuExtra;
  /** Floating zones move with the pointer from the grip (tiled zones use the HTML5 drag). */
  onGripPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Containers and floating zones can get a small show/hide button. */
  onAddShowHide?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<'filters' | 'legends' | 'parameters' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; maxHeight: number }>({
    left: 0,
    top: 0,
    maxHeight: 400,
  });
  const isSheet = zone.type === 'sheet';
  const useAsFilter = zone.useAsFilter === true;
  const ignoreActions = (zone as Zone2 & { ignoreActions?: boolean }).ignoreActions === true;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  // The menu lives in a portal on document.body so the dashboard surface cannot clip it; it flips
  // above the button when there is no room below and scrolls if it is taller than the window.
  useLayoutEffect(() => {
    if (!open) return;
    const button = moreRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!button || !menu) return;
    const margin = 8;
    const height = Math.min(menu.scrollHeight, window.innerHeight - 2 * margin);
    const below = window.innerHeight - button.bottom - margin;
    const top =
      height <= below ? button.bottom + 2 : Math.max(margin, button.top - height - 2);
    const width = menu.offsetWidth || 180;
    setMenuPos({
      left: Math.max(margin, Math.min(button.right - width, window.innerWidth - width - margin)),
      top: height <= below || button.top - height - 2 >= margin ? top : margin,
      maxHeight: window.innerHeight - 2 * margin,
    });
  }, [open, group]);

  const submenu = (
    key: 'filters' | 'legends' | 'parameters',
    label: string,
    items: { name: string; checked: boolean }[],
    pick: (name: string) => void,
  ) => (
    <>
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={group === key}
        onClick={() => setGroup(group === key ? null : key)}
      >
        {label} ▸
      </button>
      {group === key &&
        (items.length ? (
          items.map((item) => (
            <button
              key={item.name}
              type="button"
              role="menuitemcheckbox"
              aria-checked={item.checked}
              className="dash-zone__submenu-item"
              onClick={() => {
                pick(item.name);
                setOpen(false);
                setGroup(null);
              }}
            >
              {item.name}
            </button>
          ))
        ) : (
          <div className="dash-zone__menu-label">None available</div>
        ))}
    </>
  );

  const choose = (patch: Patch) => {
    onPatch(patch);
    setOpen(false);
  };

  return (
    <div
      ref={rootRef}
      className="dash-zone__toolbar2"
      data-testid="zone-toolbar"
      onClick={(event) => event.stopPropagation()}
    >
      <span
        className="dash-zone__grip"
        title="Drag to move"
        data-testid="zone-grip"
        onPointerDown={onGripPointerDown}
      >
        <GripVertical size={14} aria-hidden="true" />
      </span>
      {isSheet && (
        <button
          type="button"
          aria-label="Use as filter"
          title="Use as Filter"
          aria-pressed={useAsFilter}
          className={useAsFilter ? 'is-on' : ''}
          onClick={() => onPatch({ useAsFilter: !useAsFilter })}
        >
          <Filter size={14} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        ref={moreRef}
        aria-label="More options"
        title="More options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Remove zone ${zone.id}`}
        title="Remove"
        onClick={onRemove}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
        <div
          ref={menuRef}
          className="dash-zone__menu"
          role="menu"
          style={{ position: 'fixed', left: menuPos.left, top: menuPos.top, maxHeight: menuPos.maxHeight, overflowY: 'auto', zIndex: 2000 }}
          onClick={(event) => event.stopPropagation()}
        >
          {isSheet && (
            <>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={useAsFilter}
                onClick={() => choose({ useAsFilter: !useAsFilter })}
              >
                Use as Filter
              </button>
              <div className="dash-zone__menu-label">Fit</div>
              {FITS.map((fit) => (
                <button
                  key={fit.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={(zone.fit ?? 'standard') === fit.value}
                  onClick={() => choose({ fit: fit.value })}
                >
                  {fit.label}
                </button>
              ))}
            </>
          )}
          {isSheet && extra && (
            <>
              {submenu('filters', 'Filters', extra.filters, extra.onFilter)}
              {submenu('legends', 'Legends', extra.legends, extra.onLegend)}
              {submenu('parameters', 'Parameters', extra.parameters, extra.onParameter)}
            </>
          )}
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={zone.showTitle !== false}
            onClick={() => choose({ showTitle: zone.showTitle === false })}
          >
            Title
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={zone.floating}
            onClick={() => choose({ floating: !zone.floating })}
          >
            Floating
          </button>
          {onAddShowHide && (zone.type === 'container' || zone.floating) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onAddShowHide();
              }}
            >
              Add Show/Hide Button
            </button>
          )}
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={ignoreActions}
            onClick={() => choose({ ignoreActions: !ignoreActions })}
          >
            Ignore Actions
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          >
            Remove from Dashboard
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
