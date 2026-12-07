// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Bell,
  ChevronDown,
  Download,
  Mail,
  Maximize2,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  Share2,
  Undo2,
} from 'lucide-react';
import type { CustomView } from '../types';
import '../styles/viewtoolbar.css';

export type ViewDownloadKind = 'image' | 'data' | 'crosstab' | 'pdf' | 'powerpoint' | 'workbook';

export interface ViewToolbarProps {
  onUndo?: () => void;
  onRedo?: () => void;
  onRevert?: () => void;
  onRefresh?: () => void;
  onTogglePause?: () => void;
  paused?: boolean;
  onAlerts?: () => void;
  onSubscribe?: () => void;
  onEdit?: () => void;
  onDownload?: (kind: ViewDownloadKind) => void;
  /** Offer Download > Tableau Workbook (needs the ExportXml capability). */
  canDownloadWorkbook?: boolean;
  onShare?: () => void;
  onToggleComments?: () => void;
  commentCount?: number;
  onFullScreen?: () => void;
  customViewName?: string;
  onCustomViews?: () => void;
  /** Custom views of the current view: with onSelectCustomView the "View:" button opens a menu (Original, each view, Save, Manage). */
  customViews?: CustomView[];
  activeCustomViewId?: number | null;
  onSelectCustomView?: (view: CustomView | null) => void;
  onSaveCustomView?: () => void;
  dataDetails?: () => void;
}

interface IconActionProps {
  testId: string;
  label: string;
  onClick?: () => void;
  children: ReactNode;
}

function IconAction({ testId, label, onClick, children }: IconActionProps) {
  return (
    <button
      type="button"
      className="srv-vt-btn"
      aria-label={label}
      title={label}
      data-testid={testId}
      disabled={!onClick}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const downloadItems: Array<{ label: string; kind: ViewDownloadKind }> = [
  { label: 'Image', kind: 'image' },
  { label: 'Data', kind: 'data' },
  { label: 'Crosstab', kind: 'crosstab' },
  { label: 'PDF', kind: 'pdf' },
  { label: 'PowerPoint', kind: 'powerpoint' },
  { label: 'Tableau Workbook (.twbx)', kind: 'workbook' },
];

export function ViewToolbar({
  onUndo,
  onRedo,
  onRevert,
  onRefresh,
  onTogglePause,
  paused = false,
  onAlerts,
  onSubscribe,
  onEdit,
  onDownload,
  canDownloadWorkbook = false,
  onShare,
  onToggleComments,
  commentCount,
  onFullScreen,
  customViewName,
  onCustomViews,
  customViews = [],
  activeCustomViewId = null,
  onSelectCustomView,
  onSaveCustomView,
  dataDetails,
}: ViewToolbarProps) {
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [customMenuOpen, setCustomMenuOpen] = useState(false);
  const customContainerRef = useRef<HTMLDivElement>(null);
  const downloadContainerRef = useRef<HTMLDivElement>(null);
  const downloadButtonRef = useRef<HTMLButtonElement>(null);
  const pauseLabel = paused ? 'Play' : 'Pause';

  useEffect(() => {
    if (!downloadOpen) {
      return;
    }

    const closeOnOutsideInteraction = (event: Event) => {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        !downloadContainerRef.current?.contains(target)
      ) {
        setDownloadOpen(false);
      }
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDownloadOpen(false);
        downloadButtonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', closeOnOutsideInteraction);
    document.addEventListener('click', closeOnOutsideInteraction);
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      document.removeEventListener('mousedown', closeOnOutsideInteraction);
      document.removeEventListener('click', closeOnOutsideInteraction);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [downloadOpen]);

  useEffect(() => {
    if (!customMenuOpen) {
      return undefined;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !customContainerRef.current?.contains(event.target)
      ) {
        setCustomMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCustomMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [customMenuOpen]);

  return (
    <div className="srv-viewtoolbar" role="toolbar" aria-label="View toolbar">
      <IconAction testId="vt-undo" label="Undo" onClick={onUndo}>
        <Undo2 size={16} aria-hidden="true" focusable="false" />
      </IconAction>
      <IconAction testId="vt-redo" label="Redo" onClick={onRedo}>
        <Redo2 size={16} aria-hidden="true" focusable="false" />
      </IconAction>
      <IconAction testId="vt-revert" label="Revert" onClick={onRevert}>
        <RotateCcw size={16} aria-hidden="true" focusable="false" />
      </IconAction>
      <IconAction testId="vt-refresh" label="Refresh" onClick={onRefresh}>
        <RefreshCw size={16} aria-hidden="true" focusable="false" />
      </IconAction>
      <IconAction testId="vt-pause" label={pauseLabel} onClick={onTogglePause}>
        {paused ? (
          <Play size={16} aria-hidden="true" focusable="false" />
        ) : (
          <Pause size={16} aria-hidden="true" focusable="false" />
        )}
      </IconAction>

      <span className="srv-vt-sep" role="separator" aria-orientation="vertical" />

      <IconAction testId="vt-alerts" label="Alerts" onClick={onAlerts}>
        <Bell size={16} aria-hidden="true" focusable="false" />
      </IconAction>
      <IconAction testId="vt-subscribe" label="Subscribe" onClick={onSubscribe}>
        <Mail size={16} aria-hidden="true" focusable="false" />
      </IconAction>

      {dataDetails && (
        <button
          type="button"
          className="srv-vt-btn"
          aria-label="Data Details"
          title="Data Details"
          data-testid="vt-datadetails"
          onClick={dataDetails}
        >
          <span>Data Details</span>
        </button>
      )}

      {onEdit && (
        <button
          type="button"
          className="srv-vt-btn"
          aria-label="Edit"
          title="Edit"
          data-testid="vt-edit"
          onClick={onEdit}
        >
          <Pencil size={16} aria-hidden="true" focusable="false" />
          <span>Edit</span>
        </button>
      )}

      <div className="srv-vt-download" ref={downloadContainerRef}>
        <button
          ref={downloadButtonRef}
          type="button"
          className="srv-vt-btn"
          aria-label="Download"
          aria-haspopup="menu"
          aria-expanded={downloadOpen}
          title="Download"
          data-testid="vt-download"
          disabled={!onDownload}
          onClick={() => {
            if (onDownload) {
              setDownloadOpen((open) => !open);
            }
          }}
        >
          <Download size={16} aria-hidden="true" focusable="false" />
          <span>Download</span>
          <ChevronDown size={12} aria-hidden="true" focusable="false" />
        </button>

        {downloadOpen && onDownload ? (
          <div className="srv-vt-menu" role="menu" aria-label="Download options">
            {downloadItems
              .filter(({ kind }) => kind !== 'workbook' || canDownloadWorkbook)
              .map(({ label, kind }) => (
              <button
                key={kind}
                type="button"
                className="srv-vt-menu-item"
                role="menuitem"
                data-testid={`vt-download-${kind}`}
                onClick={() => {
                  setDownloadOpen(false);
                  onDownload(kind);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className="srv-vt-btn"
        aria-label="Share"
        title="Share"
        data-testid="vt-share"
        disabled={!onShare}
        onClick={onShare}
      >
        <Share2 size={16} aria-hidden="true" focusable="false" />
        <span>Share</span>
      </button>

      <button
        type="button"
        className="srv-vt-btn"
        aria-label="Comments"
        title="Comments"
        data-testid="vt-comments"
        disabled={!onToggleComments}
        onClick={onToggleComments}
      >
        <MessageSquare size={16} aria-hidden="true" focusable="false" />
        <span>Comments</span>
        {commentCount !== undefined && commentCount > 0 && (
          <span className="srv-vt-badge" aria-hidden="true">
            {commentCount}
          </span>
        )}
      </button>

      <button
        type="button"
        className="srv-vt-btn"
        aria-label="Full Screen"
        title="Full Screen"
        data-testid="vt-fullscreen"
        disabled={!onFullScreen}
        onClick={onFullScreen}
      >
        <Maximize2 size={16} aria-hidden="true" focusable="false" />
        <span>Full Screen</span>
      </button>

      <span className="srv-vt-spacer" />

      <div className="srv-vt-download" ref={customContainerRef}>
        <button
          type="button"
          className="srv-vt-btn"
          title="Custom views"
          aria-haspopup={onSelectCustomView ? 'menu' : undefined}
          aria-expanded={onSelectCustomView ? customMenuOpen : undefined}
          data-testid="vt-customviews"
          disabled={!onCustomViews && !onSelectCustomView}
          onClick={() => {
            if (onSelectCustomView) {
              setCustomMenuOpen((open) => !open);
            } else {
              onCustomViews?.();
            }
          }}
        >
          <span>View: {customViewName ?? 'Original'}</span>
          <ChevronDown size={12} aria-hidden="true" focusable="false" />
        </button>

        {customMenuOpen && onSelectCustomView ? (
          <div
            className="srv-vt-menu srv-vt-menu-right"
            role="menu"
            aria-label="Custom views"
            data-testid="vt-customviews-menu"
          >
            <button
              type="button"
              className="srv-vt-menu-item"
              role="menuitemradio"
              aria-checked={activeCustomViewId === null}
              data-testid="vt-cv-original"
              onClick={() => {
                setCustomMenuOpen(false);
                onSelectCustomView(null);
              }}
            >
              Original
            </button>
            {customViews.map((view) => (
              <button
                key={view.id}
                type="button"
                className="srv-vt-menu-item"
                role="menuitemradio"
                aria-checked={activeCustomViewId === view.id}
                data-testid={`vt-cv-${view.id}`}
                onClick={() => {
                  setCustomMenuOpen(false);
                  onSelectCustomView(view);
                }}
              >
                {view.name}
                {view.isDefault ? ' (default)' : ''}
              </button>
            ))}
            <div className="srv-vt-menu-sep" role="separator" />
            <button
              type="button"
              className="srv-vt-menu-item"
              role="menuitem"
              data-testid="vt-cv-save"
              disabled={!onSaveCustomView}
              onClick={() => {
                setCustomMenuOpen(false);
                onSaveCustomView?.();
              }}
            >
              Save Current View…
            </button>
            <button
              type="button"
              className="srv-vt-menu-item"
              role="menuitem"
              data-testid="vt-cv-manage"
              disabled={!onCustomViews}
              onClick={() => {
                setCustomMenuOpen(false);
                onCustomViews?.();
              }}
            >
              Manage…
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
