// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Star } from 'lucide-react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import { formatDateOnly } from '../format';
import { useSession } from '../session';
import type { CustomView, WorkbookDetail } from '../types';
import { CustomViews } from './CustomViews';
import { ExportMenu } from './ExportMenu';
import { ItemActions } from './ItemActions';
import { AddToCollectionDialog } from './CollectionsPage';
import { DescriptionDialog, TagChips, TagEditorDialog } from './TagEditorDialog';
import '../styles/workbookoverview.css';

type OverviewTab = 'views' | 'datasources' | 'customviews';

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function formatDate(value: string): string {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }
  return formatDateOnly(timestamp);
}

function readCustomViewCount(workbook: WorkbookDetail): number | null {
  const detail = workbook as unknown as {
    customViews?: unknown;
    customViewCount?: unknown;
  };

  if (Array.isArray(detail.customViews)) {
    return detail.customViews.length;
  }
  if (typeof detail.customViewCount === 'number') {
    return detail.customViewCount;
  }
  if (typeof detail.customViews === 'number') {
    return detail.customViews;
  }
  return null;
}

function WorkbookGlyph(): ReactElement {
  return (
    <svg
      className="srv-wbo-workbook-glyph"
      width="48"
      height="48"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="0.5"
        y="0.5"
        width="47"
        height="47"
        rx="3"
        fill="#ffffff"
        stroke="#d4d4d4"
      />
      <rect x="12" y="25" width="5" height="10" fill="#196085" />
      <rect x="21" y="16" width="5" height="19" fill="#196085" />
      <rect x="30" y="21" width="5" height="14" fill="#196085" />
      <path d="M10 37.5h28" stroke="#666666" strokeWidth="1" />
    </svg>
  );
}

function ViewTypeGlyph({
  kind,
}: {
  kind: 'sheet' | 'dashboard';
}): ReactElement {
  if (kind === 'dashboard') {
    return (
      <svg
        className="srv-wbo-view-glyph"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        aria-hidden="true"
        focusable="false"
      >
        <rect
          x="3"
          y="3"
          width="6"
          height="6"
          fill="#fafafa"
          stroke="#196085"
        />
        <rect
          x="11"
          y="3"
          width="6"
          height="6"
          fill="#fafafa"
          stroke="#196085"
        />
        <rect
          x="3"
          y="11"
          width="6"
          height="6"
          fill="#fafafa"
          stroke="#196085"
        />
        <rect
          x="11"
          y="11"
          width="6"
          height="6"
          fill="#fafafa"
          stroke="#196085"
        />
      </svg>
    );
  }

  return (
    <svg
      className="srv-wbo-view-glyph"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="10" width="3" height="6" fill="#196085" />
      <rect x="8.5" y="5" width="3" height="11" fill="#196085" />
      <rect x="14" y="8" width="3" height="8" fill="#196085" />
      <path d="M2 17.5h16" stroke="#666666" strokeWidth="1" />
    </svg>
  );
}

export function WorkbookOverview({
  workbookId,
}: {
  workbookId: number;
}): ReactElement {
  const { me } = useSession();
  const [workbook, setWorkbook] = useState<WorkbookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<OverviewTab>('views');
  const [tagDialog, setTagDialog] = useState<{ kind: 'workbook' } | { kind: 'view'; view: string } | null>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const requestVersionRef = useRef(0);
  const loggedWorkbookRef = useRef<number | null>(null);

  const currentUserId = me?.user.id ?? 0;
  const isAdmin = me?.isAdmin ?? false;

  const loadWorkbook = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;

    setLoading(true);
    setWorkbook(null);
    setNotFound(false);
    setLoadError(null);
    setFavoriteError(null);

    try {
      const detail = await serverApi.getWorkbook(workbookId);
      if (version === requestVersionRef.current) {
        setWorkbook(detail);
      }
    } catch (cause: unknown) {
      if (version !== requestVersionRef.current) {
        return;
      }

      setWorkbook(null);
      if (httpStatus(cause) === 404) {
        setNotFound(true);
      } else {
        setLoadError(errorMessage(cause, 'Could not load workbook'));
      }
    } finally {
      if (version === requestVersionRef.current) {
        setLoading(false);
      }
    }
  }, [workbookId]);

  useEffect(() => {
    void loadWorkbook();

    return () => {
      requestVersionRef.current += 1;
    };
  }, [loadWorkbook]);

  useEffect(() => {
    if (loggedWorkbookRef.current === workbookId) {
      return;
    }
    loggedWorkbookRef.current = workbookId;

    async function logWorkbookView(): Promise<void> {
      try {
        await serverApi.logView('workbook', workbookId);
      } catch {
        // View logging is best-effort and must not interrupt workbook rendering.
      }
    }

    void logWorkbookView();
  }, [workbookId]);

  async function toggleFavorite(): Promise<void> {
    if (workbook === null || favoriteSaving) {
      return;
    }

    const wasFavorite = workbook.favorite;
    const itemId = workbook.id;
    setFavoriteSaving(true);
    setFavoriteError(null);

    try {
      if (wasFavorite) {
        await serverApi.removeFavorite('workbook', itemId);
      } else {
        await serverApi.addFavorite('workbook', itemId);
      }

      setWorkbook((current) => {
        if (current === null || current.id !== itemId) {
          return current;
        }
        return { ...current, favorite: !wasFavorite };
      });
    } catch (cause: unknown) {
      setFavoriteError(errorMessage(cause, 'Could not update favorite'));
    } finally {
      setFavoriteSaving(false);
    }
  }

  if (loading) {
    return (
      <div
        className="srv-wbo srv-wbo-status"
        data-testid="workbook-overview"
        role="status"
      >
        <div className="srv-wbo-status-content">Loading workbook…</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="srv-wbo srv-wbo-status" data-testid="workbook-overview">
        <div className="srv-wbo-status-content" role="alert">
          <p className="srv-wbo-not-found">
            This workbook does not exist or you cannot see it
          </p>
          <a className="srv-wbo-back-link" href={routeHref('explore')}>
            Back to explore
          </a>
        </div>
      </div>
    );
  }

  if (workbook === null || loadError !== null) {
    return (
      <div className="srv-wbo srv-wbo-status" data-testid="workbook-overview">
        <div className="srv-wbo-status-content" role="alert">
          <p className="srv-wbo-load-error">
            {loadError ?? 'Could not load workbook'}
          </p>
          <button
            type="button"
            className="srv-wbo-retry"
            onClick={() => {
              void loadWorkbook();
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const selectedView = workbook.views[0];
  const selectedViewName = selectedView?.name ?? '';
  const canTag = workbook.capabilities.includes('Write');
  const viewTagOptions = Array.from(new Set(workbook.views.flatMap((view) => view.tags ?? []))).sort();
  const shownViews = tagFilter ? workbook.views.filter((view) => (view.tags ?? []).includes(tagFilter)) : workbook.views;
  const canExportImage = workbook.capabilities.includes('ExportImage');
  const canExportData = workbook.capabilities.includes('ExportData');
  const customViewCount = readCustomViewCount(workbook);
  const editorHref = `/?server=${workbook.id}&view=${encodeURIComponent(
    selectedViewName,
  )}`;

  function handleApplyCustomView(customView: CustomView): void {
    const href = `${editorHref}&customView=${encodeURIComponent(
      String(customView.id),
    )}`;
    const editorWindow = window.open(href, '_blank');
    if (editorWindow !== null) {
      editorWindow.opener = null;
    }
  }

  return (
    <div className="srv-wbo" data-testid="workbook-overview">
      <header className="srv-wbo-header">
        <div className="srv-wbo-glyph">
          <WorkbookGlyph />
        </div>

        <div className="srv-wbo-heading">
          <a
            className="srv-wbo-project"
            href={routeHref('explore', { projectId: workbook.projectId })}
          >
            {workbook.projectPath}
          </a>

          <div className="srv-wbo-title-row">
            <h1 className="srv-wbo-title" data-testid="workbook-title">
              {workbook.name}
            </h1>

            <button
              type="button"
              className="srv-wbo-favorite"
              data-testid="fav-toggle"
              aria-label={
                workbook.favorite
                  ? 'Remove from favorites'
                  : 'Add to favorites'
              }
              aria-pressed={workbook.favorite}
              title={
                workbook.favorite
                  ? 'Remove from favorites'
                  : 'Add to favorites'
              }
              disabled={favoriteSaving}
              onClick={() => {
                void toggleFavorite();
              }}
            >
              <Star
                aria-hidden="true"
                size={20}
                fill={workbook.favorite ? 'currentColor' : 'none'}
              />
            </button>

            <ItemActions
              kind="workbooks"
              item={{
                id: workbook.id,
                name: workbook.name,
                projectId: workbook.projectId,
                ownerId: workbook.ownerId,
                capabilities: workbook.capabilities,
              }}
              isAdmin={isAdmin}
              extraActions={[
                { key: 'collection', label: 'Add to Collection…', onSelect: () => setCollectionOpen(true) },
                ...(canTag
                  ? [
                      { key: 'tags', label: 'Tags…', onSelect: () => setTagDialog({ kind: 'workbook' }) },
                      { key: 'description', label: 'Edit Description…', onSelect: () => setDescriptionOpen(true) },
                    ]
                  : []),
              ]}
              onChanged={() => {
                void loadWorkbook();
              }}
              onDeleted={() => {
                navigate(
                  routeHref('explore', { projectId: workbook.projectId }),
                );
              }}
            />
          </div>

          <TagChips tags={workbook.tags ?? []} testId="wbo-tags" label="Workbook tags" />

          <div className="srv-wbo-meta">
            <span>
              Owner <b>{workbook.ownerName}</b>
            </span>
            <span>
              Updated{' '}
              <b>
                <time dateTime={workbook.updatedAt}>
                  {formatDate(workbook.updatedAt)}
                </time>
              </b>
            </span>
          </div>

          {workbook.description && (
            <p className="srv-wbo-description">{workbook.description}</p>
          )}

          <a
            className="srv-wbo-open-editor"
            data-testid="open-in-editor"
            href={editorHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in editor
          </a>
        </div>
      </header>

      {favoriteError && (
        <p className="srv-wbo-action-error" role="alert">
          {favoriteError}
        </p>
      )}

      <div className="srv-wbo-tabs" role="tablist" aria-label="Workbook content">
        <button
          id="srv-wbo-tab-views"
          type="button"
          role="tab"
          className="srv-wbo-tab"
          data-testid="wbo-tab-views"
          aria-selected={activeTab === 'views'}
          aria-controls="srv-wbo-panel-views"
          onClick={() => setActiveTab('views')}
        >
          Views <span className="srv-wbo-count">{workbook.views.length}</span>
        </button>
        <button
          id="srv-wbo-tab-datasources"
          type="button"
          role="tab"
          className="srv-wbo-tab"
          data-testid="wbo-tab-datasources"
          aria-selected={activeTab === 'datasources'}
          aria-controls="srv-wbo-panel-datasources"
          onClick={() => setActiveTab('datasources')}
        >
          Data Sources{' '}
          <span className="srv-wbo-count">
            {workbook.usesDatasources.length}
          </span>
        </button>
        <button
          id="srv-wbo-tab-customviews"
          type="button"
          role="tab"
          className="srv-wbo-tab"
          data-testid="wbo-tab-customviews"
          aria-selected={activeTab === 'customviews'}
          aria-controls="srv-wbo-panel-customviews"
          onClick={() => setActiveTab('customviews')}
        >
          Custom Views{' '}
          {customViewCount !== null && (
            <span className="srv-wbo-count">{customViewCount}</span>
          )}
        </button>
      </div>

      {activeTab === 'views' && (
        <section
          id="srv-wbo-panel-views"
          className="srv-wbo-panel"
          role="tabpanel"
          aria-labelledby="srv-wbo-tab-views"
        >
          {viewTagOptions.length > 0 && (
            <div className="srv-wbo-tag-filter">
              <label htmlFor="wbo-tag-filter">Tag</label>
              <select id="wbo-tag-filter" data-testid="wbo-tag-filter" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                <option value="">All views</option>
                {viewTagOptions.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>
          )}
          <ul className="srv-wbo-views" data-testid="wbo-views">
            <li className="srv-wbo-view-header">
              <span>Type</span>
              <span>Name</span>
              <span>Actions</span>
            </li>

            {shownViews.length === 0 ? (
              <li className="srv-wbo-views-empty">
                This workbook does not contain any visible views.
              </li>
            ) : (
              shownViews.map((view) => (
                <li className="srv-wbo-view-row" key={view.name} data-testid={`wbo-view-row-${view.name}`}>
                  <span
                    className="srv-wbo-view-type"
                    title={view.kind === 'sheet' ? 'Sheet' : 'Dashboard'}
                  >
                    <ViewTypeGlyph kind={view.kind} />
                  </span>
                  <span className="srv-wbo-view-name">
                    <a
                      data-testid={`wbo-view-${view.name}`}
                      href={routeHref('workbook', {
                        id: workbook.id,
                        view: view.name,
                      })}
                    >
                      {view.name}
                    </a>
                    <TagChips tags={view.tags ?? []} testId={`wbo-view-tags-${view.name}`} />
                  </span>
                  <span className="srv-wbo-view-actions">
                    {canTag && (
                      <button
                        type="button"
                        className="srv-btn srv-btn-quiet"
                        data-testid={`wbo-view-tags-edit-${view.name}`}
                        onClick={() => setTagDialog({ kind: 'view', view: view.name })}
                      >
                        Tags…
                      </button>
                    )}
                    {(canExportImage ||
                      (view.kind === 'sheet' && canExportData)) && (
                      <ExportMenu
                        workbookId={workbook.id}
                        view={view.name}
                        kind={view.kind}
                        capabilities={workbook.capabilities}
                      />
                    )}
                  </span>
                </li>
              ))
            )}
          </ul>
        </section>
      )}

      {activeTab === 'datasources' && (
        <section
          id="srv-wbo-panel-datasources"
          className="srv-wbo-panel"
          role="tabpanel"
          aria-labelledby="srv-wbo-tab-datasources"
        >
          <ul
            className="srv-wbo-datasources-list"
            data-testid="uses-datasources"
          >
            {workbook.usesDatasources.length === 0 ? (
              <li className="srv-wbo-datasources-empty">
                No data sources listed.
              </li>
            ) : (
              workbook.usesDatasources.map((datasource) => (
                <li className="srv-wbo-datasource" key={datasource.id}>
                  <div className="srv-wbo-datasource-main">
                    <a
                      className="srv-wbo-datasource-link"
                      href={routeHref('datasource', { id: datasource.id })}
                    >
                      {datasource.name}
                    </a>
                    {datasource.certified && (
                      <span className="srv-wbo-certified">Certified</span>
                    )}
                  </div>
                  {!datasource.accessible && (
                    <span className="srv-wbo-no-access">no access</span>
                  )}
                </li>
              ))
            )}
          </ul>
        </section>
      )}

      {activeTab === 'customviews' && (
        <section
          id="srv-wbo-panel-customviews"
          className="srv-wbo-panel"
          role="tabpanel"
          aria-labelledby="srv-wbo-tab-customviews"
        >
          {selectedViewName ? (
            <CustomViews
              workbookId={workbook.id}
              viewName={selectedViewName}
              getState={() => ({})}
              currentUserId={currentUserId}
              onApply={handleApplyCustomView}
            />
          ) : (
            <p className="srv-wbo-empty">No custom views for this view.</p>
          )}
        </section>
      )}

      {collectionOpen && (
        <AddToCollectionDialog itemType="workbook" itemId={workbook.id} itemName={workbook.name} onClose={() => setCollectionOpen(false)} />
      )}

      {descriptionOpen && (
        <DescriptionDialog
          description={workbook.description ?? ''}
          save={(next) => serverApi.patchWorkbook(workbook.id, { description: next })}
          onClose={() => setDescriptionOpen(false)}
          onSaved={() => {
            void loadWorkbook();
          }}
        />
      )}

      {tagDialog !== null && (
        <TagEditorDialog
          title={tagDialog.kind === 'view' ? `Tags: ${tagDialog.view}` : 'Tags'}
          tags={
            tagDialog.kind === 'view'
              ? workbook.views.find((view) => view.name === tagDialog.view)?.tags ?? []
              : workbook.tags ?? []
          }
          save={(next) =>
            tagDialog.kind === 'view'
              ? serverApi.setViewTags(workbook.id, tagDialog.view, next)
              : serverApi.patchWorkbook(workbook.id, { tags: next })
          }
          onClose={() => setTagDialog(null)}
          onSaved={() => {
            void loadWorkbook();
          }}
        />
      )}
    </div>
  );
}
