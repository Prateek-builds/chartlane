// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import type { Zone2 } from './spec2';
import './LayoutTree.css';

type LayoutTreeProps = {
  zones: Zone2[];
  root?: string;
  selectedId: string | null;
  hidden: Set<string>;
  onSelect: (id: string) => void;
  onToggleVisible: (id: string) => void;
};

function readString(zone: Zone2, property: string): string | undefined {
  const value = (zone as unknown as Record<string, unknown>)[property];
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined;
}

function childrenOf(zone: Zone2): string[] {
  const children = (zone as unknown as { children?: unknown }).children;
  if (!Array.isArray(children)) {
    return [];
  }
  return children.filter((id): id is string => typeof id === 'string');
}

function isContainer(zone: Zone2): boolean {
  return zone.type === 'container';
}

function isFloating(zone: Zone2): boolean {
  return (zone as unknown as { floating?: unknown }).floating === true;
}

function displayName(zone: Zone2): string {
  const sheetName =
    readString(zone, 'sheet') ??
    readString(zone, 'sheetName') ??
    (zone.type === 'sheet' ? readString(zone, 'name') : undefined);
  if (sheetName) {
    return sheetName;
  }

  const field = readString(zone, 'field');
  if (field) {
    return field;
  }

  const label = readString(zone, 'label');
  if (label) {
    return label;
  }

  const text = readString(zone, 'text');
  if (text) {
    return text.slice(0, 20);
  }

  return zone.type;
}

export function LayoutTree({
  zones,
  root,
  selectedId,
  hidden,
  onSelect,
  onToggleVisible,
}: LayoutTreeProps) {
  const zonesById = new Map<string, Zone2>();
  for (const zone of zones) {
    zonesById.set(zone.id, zone);
  }

  const rootZone =
    (root ? zonesById.get(root) : undefined) ??
    zonesById.get('root') ??
    zones.find(isContainer);

  const listedInContainer = new Set<string>();
  for (const zone of zones) {
    if (!isContainer(zone)) {
      continue;
    }
    for (const childId of childrenOf(zone)) {
      listedInContainer.add(childId);
    }
  }

  const floatingZones = zones.filter(
    (zone) =>
      isFloating(zone) &&
      !listedInContainer.has(zone.id) &&
      zone.id !== rootZone?.id,
  );

  function renderZone(
    zone: Zone2,
    level: number,
    ancestors: ReadonlySet<string>,
  ): ReactNode {
    const path = new Set(ancestors);
    path.add(zone.id);

    const childZones: Zone2[] = [];
    const seenChildIds = new Set<string>();
    for (const childId of childrenOf(zone)) {
      if (seenChildIds.has(childId) || path.has(childId)) {
        continue;
      }
      seenChildIds.add(childId);

      const child = zonesById.get(childId);
      if (child) {
        childZones.push(child);
      }
    }

    const name = displayName(zone);
    const selected = selectedId === zone.id;
    const visible = zone.visible !== false && !hidden.has(zone.id);

    return (
      <li
        key={zone.id}
        role="treeitem"
        aria-level={level}
        aria-selected={selected}
        aria-expanded={childZones.length > 0 ? true : undefined}
        tabIndex={0}
        className={`layout-tree__item${selected ? ' is-selected' : ''}${
          visible ? '' : ' is-hidden'
        }`}
        data-zone-id={zone.id}
        data-zone-type={zone.type}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(zone.id);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) {
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(zone.id);
          }
        }}
      >
        <div
          className="layout-tree__row"
          style={{
            paddingLeft: 8 + (level - 1) * 16,
          }}
        >
          <span className="layout-tree__type">{zone.type}</span>
          <span className="layout-tree__name">{name}</span>
          <button
            type="button"
            className="layout-tree__visibility"
            aria-label={`Toggle visibility of ${zone.id}`}
            aria-pressed={visible}
            title={visible ? 'Visible' : 'Hidden'}
            style={{ marginLeft: 'auto' }}
            onClick={(event) => {
              event.stopPropagation();
              onToggleVisible(zone.id);
            }}
          >
            <svg
              aria-hidden="true"
              focusable="false"
              width="16"
              height="16"
              viewBox="0 0 16 16"
            >
              <path
                d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4S1.5 8 1.5 8Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <circle
                cx="8"
                cy="8"
                r="1.75"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              {!visible && (
                <path
                  d="m2.5 13.5 11-11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
              )}
            </svg>
          </button>
        </div>
        {childZones.length > 0 && (
          <ul
            role="group"
            className="layout-tree__children"
            style={{ listStyle: 'none', margin: 0, padding: 0 }}
          >
            {childZones.map((child) => renderZone(child, level + 1, path))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <section className="layout-tree-panel" aria-label="Layout panel">
      <h2>Layout</h2>
      <ul
        role="tree"
        aria-label="Layout"
        className="layout-tree"
        style={{ listStyle: 'none', margin: 0, padding: 0 }}
      >
        {rootZone ? renderZone(rootZone, 1, new Set<string>()) : null}
      </ul>
      {floatingZones.length > 0 && (
        <div
          className="layout-tree__floating"
          role="group"
          aria-label="Floating"
        >
          <h3>Floating</h3>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {floatingZones.map((zone) =>
              renderZone(zone, 1, new Set<string>()),
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
