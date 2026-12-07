// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef } from 'react';

const MENU_WIDTH = 200;
const EDGE_MARGIN = 4;
const ITEM_HEIGHT = 28;

export function MarkMenu({
  x,
  y,
  items,
  onPick,
  onClose,
}: {
  x: number;
  y: number;
  items: { id: string; label: string; disabled?: boolean }[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuHeight = ITEM_HEIGHT * items.length + 8;

  const left =
    x + MENU_WIDTH > window.innerWidth
      ? window.innerWidth - MENU_WIDTH - EDGE_MARGIN
      : x;
  const top =
    y + menuHeight > window.innerHeight
      ? window.innerHeight - menuHeight - EDGE_MARGIN
      : y;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      const menu = menuRef.current;
      const target = event.target as Node | null;

      if (!menu || !menu.contains(target)) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      data-testid="mark-menu"
      style={{
        position: 'fixed',
        left,
        top,
        width: MENU_WIDTH,
        height: menuHeight,
        boxSizing: 'border-box',
        padding: EDGE_MARGIN,
        background: '#ffffff',
        border: '1px solid #d0d0d0',
        borderRadius: 4,
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        overflow: 'hidden',
        zIndex: 1000,
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            onPick(item.id);
            onClose();
          }}
          style={{
            display: 'block',
            width: '100%',
            height: ITEM_HEIGHT,
            boxSizing: 'border-box',
            padding: '0 8px',
            border: 0,
            background: 'transparent',
            textAlign: 'left',
            font: 'inherit',
            color: '#222222',
            cursor: item.disabled ? 'default' : 'pointer',
            opacity: item.disabled ? 0.5 : 1,
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
