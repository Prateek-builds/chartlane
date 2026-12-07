// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { CSSProperties, ReactNode } from 'react';
import type { Zone2 } from './spec2';

interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface ZoneFrameProps {
  zone: Zone2;
  rect: ZoneRect;
  selected?: boolean;
  children?: ReactNode;
}

export function frameStyle(zone: Zone2, rect: ZoneRect): CSSProperties {
  const style: CSSProperties = {
    position: 'absolute',
    left: rect.x,
    top: rect.y,
    width: rect.w,
    height: rect.h,
    zIndex: rect.z,
    boxSizing: 'border-box',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: zone.background ?? undefined,
  };

  if (zone.border) {
    const width = zone.border.width ?? 1;
    const color = zone.border.color ?? '#ccc';
    const borderStyle = zone.border.style ?? 'solid';
    const value = `${width}px ${borderStyle} ${color}`;
    const sides = zone.border.sides;

    if (!sides || sides.includes('top')) {
      style.borderTop = value;
    }
    if (!sides || sides.includes('right')) {
      style.borderRight = value;
    }
    if (!sides || sides.includes('bottom')) {
      style.borderBottom = value;
    }
    if (!sides || sides.includes('left')) {
      style.borderLeft = value;
    }
  }

  return style;
}

export function ZoneFrame({
  zone,
  rect,
  selected = false,
  children,
}: ZoneFrameProps) {
  const hasTitle =
    typeof zone.title === 'string' && zone.title.trim().length > 0;
  const showHeader = zone.showTitle !== false && hasTitle;

  return (
    <div
      data-testid={`zone-${zone.id}`}
      data-zone-id={zone.id}
      data-zone-type={zone.type}
      data-selected={selected ? 'true' : undefined}
      style={frameStyle(zone, rect)}
    >
      {showHeader && (
        <div
          data-testid={`zone-${zone.id}-header`}
          style={{
            flex: '0 0 auto',
            boxSizing: 'border-box',
            padding: '4px 8px',
            fontWeight: 600,
            lineHeight: 1.4,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {zone.title}
        </div>
      )}
      <div
        data-testid={`zone-${zone.id}-body`}
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </div>
  );
}
