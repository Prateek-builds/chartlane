// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Star } from 'lucide-react';
import { AlertDialog } from '../jobs/AlertDialog';
import { SubscribeDialog } from '../jobs/SubscribeDialog';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { CustomView, WorkbookDetail } from '../types';
import { Comments } from './Comments';
import { CustomViews } from './CustomViews';
import { ExportMenu } from './ExportMenu';
import { ItemActions } from './ItemActions';
import '../styles/workbook.css';

export interface WorkbookPageProps {
  workbookId: number;
  viewName?: string;
}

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
  return new Date(timestamp).toLocaleDateString();
}

export function WorkbookPage({
  workbookId,
  viewName,
}: WorkbookPageProps): ReactElement {
  const { me } = useSession();
  const [workbook, setWorkbook] = useState<WorkbookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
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
      <div className="srv-workbook-page srv-workbook-status" role="status">
        <div className="srv-workbook-status-card">Loading workbook…</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="srv-workbook-page srv-workbook-status">
        <div className="srv-workbook-status-card">
          <p className="srv-workbook-not-found">
            This workbook does not exist or you cannot see it
          </p>
          <a className="srv-workbook-back-link" href={routeHref('explore')}>
            Back to explore
          </a>
        </div>
      </div>
    );
  }

  if (workbook === null || loadError !== null) {
    return (
      <div className="srv-workbook-page srv-workbook-status">
        <div className="srv-workbook-status-card" role="alert">
          <p className="srv-workbook-load-error">
            {loadError ?? 'Could not load workbook'}
          </p>
          <button
            type="button"
            className="srv-button srv-button-secondary srv-workbook-retry"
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

  const selectedView =
    workbook.views.find((view) => view.name === viewName) ?? workbook.views[0];
  const selectedViewName = selectedView?.name ?? viewName ?? '';
  const canExportImage = workbook.capabilities.includes('ExportImage');
  const canExportData = workbook.capabilities.includes('ExportData');
  const sheetNames = workbook.views
    .filter((view) => view.kind === 'sheet')
    .map((view) => view.name);
  const editorHref = `/?server=${workbook.id}&view=${encodeURIComponent(
    selectedViewName,
  )}`;
  const previewUrl = serverApi.thumbnailUrl('workbooks', workbook.id);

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
    <div className="srv-workbook-page">
      <header className="srv-workbook-header">
        <div className="srv-workbook-heading">
          <a
            className="srv-workbook-project"
            href={routeHref('explore', { projectId: workbook.projectId })}
          >
            {workbook.projectPath}
          </a>
          <h1 className="srv-workbook-title" data-testid="workbook-title">
            {workbook.name}
          </h1>

          {workbook.description && (
            <p className="srv-workbook-description">{workbook.description}</p>
          )}

          <div className="srv-workbook-meta">
            <span className="srv-workbook-owner">
              Owner {workbook.ownerName}
            </span>
            <span className="srv-workbook-updated">
              Updated{' '}
              <time dateTime={workbook.updatedAt}>
                {formatDate(workbook.updatedAt)}
              </time>
            </span>
          </div>

          {workbook.tags.length > 0 && (
            <ul className="srv-workbook-tags" aria-label="Workbook tags">
              {workbook.tags.map((tag, index) => (
                <li className="srv-workbook-tag" key={`${tag}-${index}`}>
                  {tag}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="srv-workbook-header-actions">
          <button
            type="button"
            className="srv-button srv-button-secondary srv-workbook-favorite"
            data-testid="fav-toggle"
            aria-label={
              workbook.favorite ? 'Remove from favorites' : 'Add to favorites'
            }
            aria-pressed={workbook.favorite}
            title={workbook.favorite ? 'Remove from favorites' : 'Add to favorites'}
            disabled={favoriteSaving}
            onClick={() => {
              void toggleFavorite();
            }}
          >
            <Star
              aria-hidden="true"
              size={18}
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
            onChanged={() => {
              void loadWorkbook();
            }}
            onDeleted={() => {
              navigate(
                routeHref('explore', { projectId: workbook.projectId }),
              );
            }}
          />

          {selectedView &&
            (canExportImage ||
              (selectedView.kind === 'sheet' && canExportData)) && (
              <ExportMenu
                workbookId={workbook.id}
                view={selectedView.name}
                kind={selectedView.kind}
                capabilities={workbook.capabilities}
              />
            )}

          {canExportImage && (
            <button
              type="button"
              className="srv-button srv-button-secondary srv-workbook-subscribe"
              data-testid="subscribe-open"
              onClick={() => setSubscribeOpen(true)}
            >
              Subscribe
            </button>
          )}

          {canExportData && (
            <button
              type="button"
              className="srv-button srv-button-secondary srv-workbook-alert"
              data-testid="alert-open"
              onClick={() => setAlertOpen(true)}
            >
              Alert me
            </button>
          )}

          <a
            className="srv-button srv-button-primary srv-workbook-open-editor"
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
        <p className="srv-workbook-action-error" role="alert">
          {favoriteError}
        </p>
      )}

      {workbook.views.length > 0 && (
        <div
          className="srv-workbook-tabs"
          role="tablist"
          aria-label="Workbook views"
        >
          {workbook.views.map((view) => {
            const selected = selectedView?.name === view.name;
            return (
              <button
                type="button"
                role="tab"
                className="srv-workbook-view-tab"
                data-testid={`view-tab-${view.name}`}
                aria-selected={selected}
                key={view.name}
                onClick={() => {
                  navigate(
                    routeHref('workbook', {
                      id: workbook.id,
                      view: view.name,
                    }),
                  );
                }}
              >
                {view.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="srv-workbook-layout">
        <main className="srv-workbook-main">
          <section
            className="srv-workbook-preview"
            role="tabpanel"
            aria-label={
              selectedView ? `${selectedView.name} preview` : 'Workbook preview'
            }
          >
            <img
              className="srv-workbook-preview-image"
              src={previewUrl}
              alt={
                selectedView
                  ? `${selectedView.name} preview`
                  : `${workbook.name} preview`
              }
            />

            {selectedView ? (
              <div className="srv-workbook-preview-caption">
                <h2 className="srv-workbook-preview-name">
                  {selectedView.name}
                </h2>
                <span className="srv-workbook-view-kind">
                  {selectedView.kind}
                </span>
              </div>
            ) : (
              <div className="srv-workbook-preview-caption srv-workbook-no-views">
                <h2 className="srv-workbook-preview-name">No views</h2>
                <p>This workbook does not contain any visible views.</p>
              </div>
            )}
          </section>
        </main>

        <aside className="srv-workbook-sidebar" aria-label="Workbook details">
          <section
            className="srv-workbook-datasources"
            aria-labelledby="srv-workbook-datasources-title"
          >
            <h2
              className="srv-section-title srv-workbook-datasources-title"
              id="srv-workbook-datasources-title"
            >
              Data sources
            </h2>
            <ul
              className="srv-workbook-datasources-list"
              data-testid="uses-datasources"
            >
              {workbook.usesDatasources.length === 0 ? (
                <li className="srv-workbook-datasources-empty">
                  No data sources listed.
                </li>
              ) : (
                workbook.usesDatasources.map((datasource) => (
                  <li className="srv-workbook-datasource" key={datasource.id}>
                    <div className="srv-workbook-datasource-main">
                      <a
                        className="srv-workbook-datasource-link"
                        href={routeHref('datasource', { id: datasource.id })}
                      >
                        {datasource.name}
                      </a>
                      {datasource.certified && (
                        <span className="srv-workbook-certified">
                          Certified
                        </span>
                      )}
                    </div>
                    {!datasource.accessible && (
                      <span className="srv-workbook-no-access">no access</span>
                    )}
                  </li>
                ))
              )}
            </ul>
          </section>

          {selectedViewName && (
            <CustomViews
              workbookId={workbook.id}
              viewName={selectedViewName}
              getState={() => ({})}
              currentUserId={currentUserId}
              onApply={handleApplyCustomView}
            />
          )}

          <Comments
            workbookId={workbook.id}
            canView={workbook.capabilities.includes('ViewComments')}
            canAdd={workbook.capabilities.includes('AddComment')}
            viewName={selectedViewName || undefined}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
          />
        </aside>
      </div>

      {subscribeOpen && canExportImage && (
        <SubscribeDialog
          workbookId={workbook.id}
          views={workbook.views}
          defaultView={selectedViewName || undefined}
          onClose={() => setSubscribeOpen(false)}
        />
      )}

      {alertOpen && canExportData && (
        <AlertDialog
          workbookId={workbook.id}
          sheets={sheetNames}
          onClose={() => setAlertOpen(false)}
        />
      )}
    </div>
  );
}
