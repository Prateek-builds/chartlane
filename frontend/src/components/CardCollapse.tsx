// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/** A card's collapse/expand chevron (Pages, Filters, Marks): the card keeps its title and hides the rest. */
export function CardCollapse({ name, collapsed, onToggle }: { name: string; collapsed: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="card-collapse"
      data-testid={`collapse-${name}`}
      aria-expanded={!collapsed}
      aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${name}`}
      title={`${collapsed ? 'Expand' : 'Collapse'} ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      {collapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
    </button>
  );
}

export function useCollapsed(initial = false): [boolean, () => void] {
  const [collapsed, setCollapsed] = React.useState(initial);
  return [collapsed, React.useCallback(() => setCollapsed((value) => !value), [])];
}
