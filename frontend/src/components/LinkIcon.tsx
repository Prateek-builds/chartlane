// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Link2, Unlink } from 'lucide-react';
import './LinkIcon.css';

export function LinkIcon(props: {
  state: 'active' | 'inactive';
  fieldName: string;
  onToggle: () => void;
}) {
  const { state, fieldName, onToggle } = props;
  const active = state === 'active';
  const color = active ? '#f28e2b' : '#9a9a9a';
  const Icon = active ? Link2 : Unlink;

  return (
    <button
      type="button"
      data-testid={`link-icon-${fieldName}`}
      className="link-icon"
      aria-label={`Link on ${fieldName}: ${state} (click to toggle)`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onDragStart={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <Icon
        size={16}
        color={color}
        aria-hidden="true"
        focusable="false"
      />
    </button>
  );
}
