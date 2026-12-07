// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  ContentKind,
  DatasourceSummary,
  WorkbookSummary,
} from '../types';
import { ContentCard } from './ContentCard';
import type { ContentView } from './ContentCard';
import '../styles/explore.css';

export interface ContentGridItem {
  kind: ContentKind;
  item: WorkbookSummary | DatasourceSummary;
}

export interface ContentGridProps {
  items: ContentGridItem[];
  view: ContentView;
  onOpen: (kind: ContentKind, id: number) => void;
  onToggleFavorite: (kind: ContentKind, id: number) => void;
  emptyMessage: string;
}

export function ContentGrid({
  items,
  view,
  onOpen,
  onToggleFavorite,
  emptyMessage,
}: ContentGridProps) {
  if (items.length === 0) {
    return (
      <div
        className="srv-content-grid srv-content-grid-empty"
        data-testid="content-grid"
      >
        <p className="srv-content-empty">{emptyMessage}</p>
      </div>
    );
  }

  const cards = items.map((entry) => (
    <ContentCard
      key={`${entry.kind}-${entry.item.id}`}
      kind={entry.kind}
      item={entry.item}
      view={view}
      onOpen={() => onOpen(entry.kind, entry.item.id)}
      onToggleFavorite={() => onToggleFavorite(entry.kind, entry.item.id)}
    />
  ));

  if (view === 'list') {
    return (
      <div
        className="srv-content-grid srv-content-grid-list"
        data-testid="content-grid"
      >
        <table className="srv-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Project</th>
              <th scope="col">Owner</th>
              <th scope="col">Updated</th>
              <th scope="col" className="srv-content-favorite-cell">
                <span className="srv-visually-hidden">Favorite</span>
              </th>
            </tr>
          </thead>
          <tbody>{cards}</tbody>
        </table>
      </div>
    );
  }

  return (
    <div
      className="srv-content-grid srv-content-grid-cards"
      data-testid="content-grid"
    >
      {cards}
    </div>
  );
}
