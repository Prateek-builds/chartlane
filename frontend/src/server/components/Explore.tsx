// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { ImportButton } from './ImportDialog';
import { NewMenu, NewProjectDialog } from './NewMenu';
import '../styles/itemactions.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { FolderPlus, LayoutGrid, List } from 'lucide-react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type {
  ContentKind,
  DatasourceSummary,
  Project,
  WorkbookSummary,
} from '../types';
import type { ContentView } from './ContentCard';
import { ContentGrid } from './ContentGrid';
import type { ContentGridItem } from './ContentGrid';
import { ExploreFilters } from './ExploreFilters';
import { ProjectActions } from './ProjectActions';
import { ProjectTree } from './ProjectTree';
import '../styles/explorepage.css';

export interface ExploreProps {
  projectId: number | null;
}

type ExploreTab = 'all' | 'workbooks' | 'datasources';
type ExploreSort = 'name' | 'updated';

interface ToastState {
  message: string;
  tone: 'error' | 'success';
}

const PAGE_SIZE = 48;
const VIEW_STORAGE_KEY = 'srv.view';

function readStoredView(): ContentView {
  try {
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return stored === 'list' || stored === 'grid' ? stored : 'grid';
  } catch {
    return 'grid';
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'The request failed. Please try again.';
}

function updatedTimestamp(value: string): number {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function Explore({ projectId }: ExploreProps): ReactElement {
  const { me } = useSession();
  const [projects, setProjects] = useState<Project[]>([]);
  const [workbooks, setWorkbooks] = useState<WorkbookSummary[]>([]);
  const [datasources, setDatasources] = useState<DatasourceSummary[]>([]);
  const [workbookTotal, setWorkbookTotal] = useState(0);
  const [datasourceTotal, setDatasourceTotal] = useState(0);
  const [contentLoading, setContentLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<ExploreTab>('all');
  const [sort, setSort] = useState<ExploreSort>('updated');
  const [filters, setFilters] = useState<{
    tags: string[];
    certifiedOnly: boolean;
  }>({ tags: [], certifiedOnly: false });
  const [view, setView] = useState<ContentView>(readStoredView);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const contentGenerationRef = useRef(0);

  useEffect(() => {
    let active = true;

    async function loadProjects(): Promise<void> {
      try {
        const result = await serverApi.listProjects();
        if (active) {
          setProjects(result);
        }
      } catch (error) {
        if (active) {
          setToast({ tone: 'error', message: errorMessage(error) });
        }
      }
    }

    void loadProjects();
    return () => {
      active = false;
    };
  }, [reloadVersion]);

  useEffect(() => {
    let active = true;
    const generation = ++contentGenerationRef.current;

    setContentLoading(true);
    setLoadingMore(false);
    setWorkbooks([]);
    setDatasources([]);
    setWorkbookTotal(0);
    setDatasourceTotal(0);
    setToast((current) =>
      current?.tone === 'error' ? null : current,
    );

    async function loadContent(): Promise<void> {
      const params = {
        projectId: projectId ?? undefined,
        sort,
        limit: PAGE_SIZE,
        offset: 0,
        ...(filters.tags.length > 0 ? { tag: filters.tags } : {}),
      };

      try {
        const [workbookPage, datasourcePage] = await Promise.all([
          serverApi.listWorkbooks(params),
          serverApi.listDatasources({
            ...params,
            ...(filters.certifiedOnly ? { certified: true } : {}),
          }),
        ]);

        if (!active || generation !== contentGenerationRef.current) {
          return;
        }

        setWorkbooks(workbookPage.items);
        setDatasources(datasourcePage.items);
        setWorkbookTotal(workbookPage.total);
        setDatasourceTotal(datasourcePage.total);
      } catch (error) {
        if (active && generation === contentGenerationRef.current) {
          setToast({ tone: 'error', message: errorMessage(error) });
        }
      } finally {
        if (active && generation === contentGenerationRef.current) {
          setContentLoading(false);
        }
      }
    }

    void loadContent();

    return () => {
      active = false;
      if (contentGenerationRef.current === generation) {
        contentGenerationRef.current += 1;
      }
    };
  }, [projectId, reloadVersion, sort, filters]);

  useEffect(() => {
    setNewProjectOpen(false);
    setNewProjectName('');
    setFilters((current) =>
      current.tags.length === 0 && !current.certifiedOnly
        ? current
        : { tags: [], certifiedOnly: false },
    );
  }, [projectId]);

  const selectedProject =
    projects.find((project) => project.id === projectId) ?? null;
  const showWorkbooks = tab !== 'datasources';
  const showDatasources = tab !== 'workbooks';
  const activeTabType: 'workbook' | 'datasource' | 'all' =
    tab === 'workbooks'
      ? 'workbook'
      : tab === 'datasources'
        ? 'datasource'
        : 'all';

  const visibleItems = useMemo<ContentGridItem[]>(() => {
    const items: ContentGridItem[] = [];

    if (showWorkbooks) {
      for (const item of workbooks) {
        items.push({ kind: 'workbooks', item });
      }
    }
    if (showDatasources) {
      for (const item of datasources) {
        items.push({ kind: 'datasources', item });
      }
    }

    items.sort((left, right) => {
      const byName = left.item.name.localeCompare(right.item.name);
      const byKind = left.kind.localeCompare(right.kind);
      const byId = left.item.id - right.item.id;

      if (sort === 'name') {
        return byName || byKind || byId;
      }

      const byUpdated =
        updatedTimestamp(right.item.updatedAt) -
        updatedTimestamp(left.item.updatedAt);
      return byUpdated || byName || byKind || byId;
    });

    return items;
  }, [
    datasources,
    showDatasources,
    showWorkbooks,
    sort,
    workbooks,
  ]);

  const visibleLoaded =
    (showWorkbooks ? workbooks.length : 0) +
    (showDatasources ? datasources.length : 0);
  const visibleTotal =
    (showWorkbooks ? workbookTotal : 0) +
    (showDatasources ? datasourceTotal : 0);
  const hasMore = visibleTotal > visibleLoaded;

  const canCreateProject =
    me?.isAdmin === true ||
    (selectedProject?.capabilities.includes('ProjectLeader') ?? false);

  const headerPath = selectedProject
    ? selectedProject.path
    : projectId === null
      ? 'All projects'
      : `Project ${projectId}`;

  const emptyMessage =
    contentLoading && visibleItems.length === 0
      ? 'Loading content…'
      : tab === 'workbooks'
        ? 'No workbooks found.'
        : tab === 'datasources'
          ? 'No data sources found.'
          : selectedProject
            ? 'No content found. This project has no workbooks or data sources.'
            : 'No content found. There are no workbooks or data sources to show.';

  function reload(): void {
    setReloadVersion((current) => current + 1);
  }

  function handleProjectSelect(nextProjectId: number | null): void {
    setToast(null);
    navigate(
      routeHref(
        'explore',
        nextProjectId ? { projectId: nextProjectId } : {},
      ),
    );
  }

  function handleFiltersChange(next: {
    tags: string[];
    certifiedOnly: boolean;
  }): void {
    setFilters({
      tags: [...next.tags],
      certifiedOnly: next.certifiedOnly,
    });
    setToast(null);
  }

  function handleOpen(kind: ContentKind, id: number): void {
    navigate(
      routeHref(kind === 'workbooks' ? 'workbook' : 'datasource', { id }),
    );
  }

  function updateFavorite(
    kind: ContentKind,
    id: number,
    favorite: boolean,
  ): void {
    if (kind === 'workbooks') {
      setWorkbooks((current) =>
        current.map((item) =>
          item.id === id ? { ...item, favorite } : item,
        ),
      );
    } else {
      setDatasources((current) =>
        current.map((item) =>
          item.id === id ? { ...item, favorite } : item,
        ),
      );
    }
  }

  async function handleToggleFavorite(
    kind: ContentKind,
    id: number,
  ): Promise<void> {
    const currentItem =
      kind === 'workbooks'
        ? workbooks.find((item) => item.id === id)
        : datasources.find((item) => item.id === id);

    if (!currentItem) {
      return;
    }

    const previousFavorite = currentItem.favorite;
    const nextFavorite = !previousFavorite;
    const itemType: 'workbook' | 'datasource' =
      kind === 'workbooks' ? 'workbook' : 'datasource';

    updateFavorite(kind, id, nextFavorite);
    setToast(null);

    try {
      if (nextFavorite) {
        await serverApi.addFavorite(itemType, id);
      } else {
        await serverApi.removeFavorite(itemType, id);
      }
    } catch (error) {
      updateFavorite(kind, id, previousFavorite);
      setToast({ tone: 'error', message: errorMessage(error) });
    }
  }

  function handleToggleView(): void {
    const nextView: ContentView = view === 'grid' ? 'list' : 'grid';
    setView(nextView);

    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, nextView);
    } catch {
      // The view still works when storage is disabled or unavailable.
    }
  }

  async function handleLoadMore(): Promise<void> {
    if (contentLoading || loadingMore) {
      return;
    }

    const includeWorkbooks =
      showWorkbooks && workbookTotal > workbooks.length;
    const includeDatasources =
      showDatasources && datasourceTotal > datasources.length;

    if (!includeWorkbooks && !includeDatasources) {
      return;
    }

    const generation = contentGenerationRef.current;
    const workbookRequest = includeWorkbooks
      ? serverApi.listWorkbooks({
          projectId: projectId ?? undefined,
          sort,
          limit: PAGE_SIZE,
          offset: workbooks.length,
          ...(filters.tags.length > 0 ? { tag: filters.tags } : {}),
        })
      : Promise.resolve(null);
    const datasourceRequest = includeDatasources
      ? serverApi.listDatasources({
          projectId: projectId ?? undefined,
          sort,
          limit: PAGE_SIZE,
          offset: datasources.length,
          ...(filters.tags.length > 0 ? { tag: filters.tags } : {}),
          ...(filters.certifiedOnly ? { certified: true } : {}),
        })
      : Promise.resolve(null);

    setLoadingMore(true);
    setToast(null);

    try {
      const [workbookPage, datasourcePage] = await Promise.all([
        workbookRequest,
        datasourceRequest,
      ]);

      if (generation !== contentGenerationRef.current) {
        return;
      }

      if (workbookPage) {
        setWorkbooks((current) => [...current, ...workbookPage.items]);
        setWorkbookTotal(workbookPage.total);
      }
      if (datasourcePage) {
        setDatasources((current) => [
          ...current,
          ...datasourcePage.items,
        ]);
        setDatasourceTotal(datasourcePage.total);
      }
    } catch (error) {
      if (generation === contentGenerationRef.current) {
        setToast({ tone: 'error', message: errorMessage(error) });
      }
    } finally {
      if (generation === contentGenerationRef.current) {
        setLoadingMore(false);
      }
    }
  }

  async function handleCreateProject(): Promise<void> {
    const name = newProjectName.trim();
    if (!name || creatingProject) {
      return;
    }

    setCreatingProject(true);
    setToast(null);

    try {
      await serverApi.createProject({
        name,
        parentId: projectId ?? undefined,
      });
      setNewProjectOpen(false);
      setNewProjectName('');
      setToast({
        tone: 'success',
        message: `Project "${name}" created.`,
      });
      setReloadVersion((current) => current + 1);
    } catch (error) {
      setToast({ tone: 'error', message: errorMessage(error) });
    } finally {
      setCreatingProject(false);
    }
  }

  return (
    <section className="srv-explorepage" aria-label="Explore content">
      <div className="srv-explorepage-layout">
        <aside className="srv-explorepage-sidebar" aria-label="Projects">
          <h2 className="srv-explorepage-sidebar-title">Projects</h2>
          <ProjectTree
            projects={projects}
            selectedId={projectId}
            onSelect={handleProjectSelect}
          />
        </aside>

        <div className="srv-explorepage-main">
          <header className="srv-explorepage-header">
            <div className="srv-explorepage-heading">
              <p className="srv-explorepage-kicker">Explore</p>
              <h1 className="srv-explorepage-title">
                {selectedProject?.name ?? 'All content'}
              </h1>
              <p className="srv-explorepage-path">{headerPath}</p>
              {selectedProject?.description && (
                <p className="srv-explorepage-description">
                  {selectedProject.description}
                </p>
              )}
            </div>

            {me?.canPublish === true && projects.length > 0 && (
              <NewMenu
                projects={projects}
                projectId={projectId}
                canCreateProject={canCreateProject}
                onProjectCreated={(project) => {
                  setToast({ tone: 'success', message: `Project "${project.name}" created.` });
                  setReloadVersion((current) => current + 1);
                }}
              />
            )}

            <ImportButton projectId={projectId} />

            {selectedProject && (
              <ProjectActions
                project={selectedProject}
                isAdmin={me?.isAdmin ?? false}
                onChanged={reload}
                onDeleted={() => navigate(routeHref('explore', {}))}
              />
            )}

            {canCreateProject && (
              <button
                type="button"
                className="srv-explorepage-new-project"
                data-testid="new-project"
                onClick={() => {
                  setNewProjectName('');
                  setNewProjectOpen(true);
                  setToast(null);
                }}
              >
                <FolderPlus size={16} aria-hidden="true" />
                New project
              </button>
            )}

            {canCreateProject && newProjectOpen && (
              <NewProjectDialog
                projects={projects}
                defaultParentId={projectId}
                onClose={() => setNewProjectOpen(false)}
                onCreated={(project) => {
                  setToast({ tone: 'success', message: `Project "${project.name}" created.` });
                  setReloadVersion((current) => current + 1);
                }}
              />
            )}
          </header>

          <div className="srv-explorepage-toolbar">
            <div
              className="srv-explorepage-tabs"
              role="tablist"
              aria-label="Content type"
            >
              <button
                id="srv-explore-tab-all"
                type="button"
                role="tab"
                aria-selected={tab === 'all'}
                aria-controls="srv-explore-content"
                className={`srv-explorepage-tab${
                  tab === 'all' ? ' srv-explorepage-tab-active' : ''
                }`}
                data-testid="tab-all"
                onClick={() => setTab('all')}
              >
                All
              </button>
              <button
                id="srv-explore-tab-workbooks"
                type="button"
                role="tab"
                aria-selected={tab === 'workbooks'}
                aria-controls="srv-explore-content"
                className={`srv-explorepage-tab${
                  tab === 'workbooks' ? ' srv-explorepage-tab-active' : ''
                }`}
                data-testid="tab-workbooks"
                onClick={() => setTab('workbooks')}
              >
                Workbooks
              </button>
              <button
                id="srv-explore-tab-datasources"
                type="button"
                role="tab"
                aria-selected={tab === 'datasources'}
                aria-controls="srv-explore-content"
                className={`srv-explorepage-tab${
                  tab === 'datasources' ? ' srv-explorepage-tab-active' : ''
                }`}
                data-testid="tab-datasources"
                onClick={() => setTab('datasources')}
              >
                Data sources
              </button>
            </div>

            <div className="srv-explorepage-controls">
              <label className="srv-explorepage-sort">
                <span>Sort by</span>
                <select
                  className="srv-explorepage-sort-select"
                  data-testid="sort-select"
                  value={sort}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === 'name' || value === 'updated') {
                      setSort(value);
                      setToast(null);
                    }
                  }}
                >
                  <option value="updated">Recently updated</option>
                  <option value="name">Name</option>
                </select>
              </label>

              <button
                type="button"
                className="srv-explorepage-view-toggle"
                data-testid="view-toggle"
                aria-label={
                  view === 'grid'
                    ? 'Switch to list view'
                    : 'Switch to grid view'
                }
                title={
                  view === 'grid'
                    ? 'Switch to list view'
                    : 'Switch to grid view'
                }
                onClick={handleToggleView}
              >
                {view === 'grid' ? (
                  <List size={16} aria-hidden="true" />
                ) : (
                  <LayoutGrid size={16} aria-hidden="true" />
                )}
                <span>{view === 'grid' ? 'List view' : 'Grid view'}</span>
              </button>
            </div>
          </div>

          <ExploreFilters
            type={activeTabType}
            selectedTags={filters.tags}
            certifiedOnly={filters.certifiedOnly}
            onChange={handleFiltersChange}
          />

          {toast && (
            <div
              className={`srv-explorepage-toast srv-explorepage-toast-${toast.tone}`}
              data-testid="toast"
              role={toast.tone === 'error' ? 'alert' : 'status'}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                className="srv-explorepage-toast-dismiss"
                aria-label="Dismiss notification"
                onClick={() => setToast(null)}
              >
                ×
              </button>
            </div>
          )}

          <div
            id="srv-explore-content"
            className="srv-explorepage-content"
            role="tabpanel"
            aria-labelledby={`srv-explore-tab-${tab}`}
            aria-busy={contentLoading || loadingMore}
          >
            <ContentGrid
              items={visibleItems}
              view={view}
              onOpen={handleOpen}
              onToggleFavorite={(kind, id) => {
                void handleToggleFavorite(kind, id);
              }}
              emptyMessage={emptyMessage}
            />

            {hasMore && (
              <div className="srv-explorepage-more">
                <button
                  type="button"
                  className="srv-explorepage-load-more"
                  data-testid="load-more"
                  disabled={loadingMore || contentLoading}
                  onClick={() => {
                    void handleLoadMore();
                  }}
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
