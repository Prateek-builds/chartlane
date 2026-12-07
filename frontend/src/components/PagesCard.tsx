// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Layers, X } from 'lucide-react';
import { CardCollapse, useCollapsed } from './CardCollapse';
import { useDropTarget } from '../dnd';
import { useStore } from '../store';
import type { Field, Pill } from '../types';
import { pillLabel } from '../types';

function pagesPill(field: Field): Pill {
  const isDate = field.type === 'date' || field.type === 'datetime';

  return {
    field: field.name,
    agg: 'NONE',
    discrete: true,
    // Tableau drops the level to Year: "Year of Order Date", then members 2022, 2023...
    date: isDate ? { part: 'year', mode: 'part' } : null,
  };
}

export function PagesCard() {
  const sheet = useStore(
    (state) => state.workbook.sheets[state.activeTab],
  );
  const setPages = useStore((state) => state.setPages);
  const { props: dropProps } = useDropTarget(
    (payload) => {
      if (payload.kind === 'pill') {
        setPages(payload.pill);
        return;
      }

      if (payload.kind === 'field') {
        setPages(pagesPill(payload.field));
      }
    },
    (payload) => payload.kind === 'field' || payload.kind === 'pill',
  );

  const pages = sheet?.pages ?? null;
  const [collapsed, toggle] = useCollapsed();

  return (
    <section
      {...dropProps}
      className={`ws-card pages-card${collapsed ? ' card-collapsed' : ''}`}
      data-testid="pages-card"
      aria-label="Pages drop target"
    >
      <div className="ws-card-title">
        <Layers size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>Pages</span>
        <CardCollapse name="pages" collapsed={collapsed} onToggle={toggle} />
      </div>

      {pages ? (
        <div className="pages-pill" data-testid="pages-pill">
          <span className="pages-pill-label">{pillLabel(pages)}</span>
          <button
            type="button"
            className="pages-remove"
            data-testid="pages-remove"
            aria-label="Remove Pages field"
            onClick={() => setPages(null)}
          >
            <X size={12} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="pages-empty">Drop a field here</div>
      )}
    </section>
  );
}
