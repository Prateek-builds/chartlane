// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import '../styles/itemactions.css';
import { AddToCollectionDialog } from './CollectionsPage';
import { BadgeCheck, MoreHorizontal, Star } from 'lucide-react';
import type {
  ContentKind,
  DatasourceSummary,
  WorkbookSummary,
} from '../types';

export type ContentView = 'grid' | 'list';

export interface ContentCardProps {
  kind: ContentKind;
  item: WorkbookSummary | DatasourceSummary;
  view: ContentView;
  onOpen: () => void;
  onToggleFavorite: () => void;
}

function formatAgo(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? '' : 's'} ago`;
}

export function relativeTime(value: string, now: number = Date.now()): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || !Number.isFinite(now)) {
    return 'unknown';
  }

  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) {
    return 'just now';
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return formatAgo(minutes, 'minute');
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return formatAgo(hours, 'hour');
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return formatAgo(days, 'day');
  }
  if (days < 365) {
    return formatAgo(Math.max(1, Math.floor(days / 30)), 'month');
  }
  return formatAgo(Math.max(1, Math.floor(days / 365)), 'year');
}

/** The "…" menu of a card (shown on hover or focus): Open, favorite, copy link. */
function CardMenu({ kind, item, onOpen, onToggleFavorite }: Pick<ContentCardProps, 'kind' | 'item' | 'onOpen' | 'onToggleFavorite'>) {
  const [open, setOpen] = useState(false);
  const [collectDialog, setCollectDialog] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function copyLink(): Promise<void> {
    const path = kind === 'workbooks' ? 'workbooks' : 'datasources';
    const url = `${window.location.origin}/server#/${path}/${item.id}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // no clipboard permission: copy through a temporary field (window.prompt is not supported in embedded browsers)
      const field = document.createElement('textarea');
      field.value = url;
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(field);
      }
    }
  }

  return (
    <div className="srv-card-menu" ref={rootRef} data-open={open ? 'true' : 'false'} onClick={(event) => event.stopPropagation()}>
      <button type="button" className="srv-card-menu-button" data-testid="card-menu" aria-label={`More actions for ${item.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="srv-item-actions-menu srv-card-menu-popup" role="menu">
          <button type="button" className="srv-item-actions-item" role="menuitem" data-testid="card-menu-open" onClick={() => { setOpen(false); onOpen(); }}>
            Open
          </button>
          <button type="button" className="srv-item-actions-item" role="menuitem" data-testid="card-menu-favorite" onClick={() => { setOpen(false); onToggleFavorite(); }}>
            {item.favorite ? 'Remove from favorites' : 'Add to favorites'}
          </button>
          <button type="button" className="srv-item-actions-item" role="menuitem" data-testid="card-menu-collection" onClick={() => { setOpen(false); setCollectDialog(true); }}>
            Add to collection…
          </button>
          <button type="button" className="srv-item-actions-item" role="menuitem" data-testid="card-menu-link" onClick={() => { setOpen(false); void copyLink(); }}>
            Copy link
          </button>
        </div>
      )}
      {collectDialog && (
        <AddToCollectionDialog itemType={kind === 'workbooks' ? 'workbook' : 'datasource'} itemId={item.id} itemName={item.name} onClose={() => setCollectDialog(false)} />
      )}
    </div>
  );
}

export function ContentCard({
  kind,
  item,
  view,
  onOpen,
  onToggleFavorite,
}: ContentCardProps) {
  const certified =
    kind === 'datasources' && 'certified' in item && item.certified;
  const updatedLabel = `Updated ${relativeTime(item.updatedAt)}`;
  const favoriteLabel = item.favorite
    ? `Remove ${item.name} from favorites`
    : `Add ${item.name} to favorites`;

  const certifiedBadge = certified ? (
    <span className="srv-certified-badge">
      <BadgeCheck size={13} aria-hidden="true" />
      Certified
    </span>
  ) : null;

  const favoriteButton = (
    <button
      type="button"
      className="srv-fav-toggle"
      data-testid="fav-toggle"
      aria-label={favoriteLabel}
      aria-pressed={item.favorite}
      title={favoriteLabel}
      onClick={(event) => {
        event.stopPropagation();
        onToggleFavorite();
      }}
    >
      <Star
        size={18}
        aria-hidden="true"
        fill={item.favorite ? 'currentColor' : 'none'}
      />
    </button>
  );

  if (view === 'list') {
    return (
      <tr className="srv-content-row" onClick={onOpen}>
        <td>
          <div className="srv-content-list-name">
            <img
              className="srv-content-list-thumb"
              src={item.thumbnailUrl}
              alt=""
              loading="lazy"
            />
            <button
              type="button"
              className="srv-content-open srv-content-name"
              aria-label={`Open ${item.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpen();
              }}
            >
              {item.name}
            </button>
            {certifiedBadge}
          </div>
        </td>
        <td className="srv-content-path">{item.projectPath}</td>
        <td className="srv-content-owner">{item.ownerName}</td>
        <td>
          <time className="srv-content-updated" dateTime={item.updatedAt}>
            {updatedLabel}
          </time>
        </td>
        <td className="srv-content-favorite-cell">{favoriteButton}</td>
      </tr>
    );
  }

  return (
    <article className="srv-content-card" onClick={onOpen}>
      <button
        type="button"
        className="srv-content-card-open"
        aria-label={`Open ${item.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <span className="srv-content-thumbnail">
          <img src={item.thumbnailUrl} alt="" loading="lazy" />
        </span>
        <span className="srv-content-card-body">
          <span className="srv-content-title">
            <span className="srv-content-name">{item.name}</span>
            {certifiedBadge}
          </span>
          <span className="srv-content-path">{item.projectPath}</span>
          <span className="srv-content-owner">{item.ownerName}</span>
          <time className="srv-content-updated" dateTime={item.updatedAt}>
            {updatedLabel}
          </time>
        </span>
      </button>
      {favoriteButton}
      <CardMenu kind={kind} item={item} onOpen={onOpen} onToggleFavorite={onToggleFavorite} />
    </article>
  );
}
