// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { CatalogPage } from '../catalog/CatalogPage';
import { AdminLayout } from './admin/AdminLayout';
import { GroupsPage } from './admin/GroupsPage';
import { SitesPage } from './admin/SitesPage';
import { UsageLogPage } from './admin/UsageLogPage';
import { UsersPage } from './admin/UsersPage';
import { DatasourcePage } from './components/DatasourcePage';
import { Explore } from './components/Explore';
import { Favorites } from './components/Favorites';
import { Recents } from './components/Recents';
import { RenderPage } from './components/RenderPage';
import { SearchResults } from './components/SearchResults';
import { Shell } from './components/Shell';
import { SignIn } from './components/SignIn';
import { SsoPage } from './admin/SsoPage';
import { EmbedAppsPage } from './admin/EmbedAppsPage';
import { StatusPage } from './admin/StatusPage';
import { AccountPage } from './components/AccountPage';
import { CollectionPage, CollectionsPage } from './components/CollectionsPage';
import { EmbedRoute } from './embed/EmbedPage';
import { ToastProvider } from './components/Toast';
import { ViewPage } from './components/ViewPage';
import { WorkbookOverview } from './components/WorkbookOverview';
import { WorkbookPage } from './components/WorkbookPage';
import { RunsPage } from './jobs/RunsPage';
import { SchedulesPage } from './jobs/SchedulesPage';
import { TasksPage } from './jobs/TasksPage';
import { useRoute } from './router';
import type { Route } from './router';
import { SessionProvider, peekRememberedRoute, useSession } from './session';
import { serverApi } from './serverApi';
import type { SsoProvider } from './sso';
import './styles/base.css';

function parseNumericId(value: string | undefined): number | null {
  if (value === undefined || !/^[1-9][0-9]*$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function pageForRoute(route: Route): ReactElement {
  switch (route.name) {
    case 'explore': {
      const projectId = parseNumericId(route.params.projectId);
      return <Explore projectId={projectId} />;
    }

    case 'favorites':
      return <Favorites />;

    case 'recents':
      return <Recents />;

    case 'subscriptions':
      return <TasksPage mine />;

    case 'catalog':
      return <CatalogPage />;

    case 'search':
      return <SearchResults q={route.query.get('q') ?? ''} />;

    case 'workbook': {
      const workbookId = parseNumericId(route.params.id);
      if (workbookId === null) {
        return <Explore projectId={null} />;
      }

      const viewName = route.params.view;
      if (typeof viewName === 'string' && viewName.length > 0) {
        return <ViewPage workbookId={workbookId} viewName={viewName} />;
      }

      return <WorkbookOverview workbookId={workbookId} />;
    }

    case 'datasource': {
      const datasourceId = parseNumericId(route.params.id);
      if (datasourceId === null) {
        return <Explore projectId={null} />;
      }
      return <DatasourcePage datasourceId={datasourceId} />;
    }

    case 'render': {
      const workbookId = parseNumericId(route.params.workbookId);
      if (workbookId === null) {
        return <Explore projectId={null} />;
      }
      return (
        <RenderPage
          workbookId={workbookId}
          view={route.params.view}
          live={route.query.get('live') === '1'}
          filters={route.query.get('filters') ?? undefined}
        />
      );
    }

    case 'admin-users':
      return (
        <AdminLayout>
          <UsersPage />
        </AdminLayout>
      );

    case 'admin-groups':
      return (
        <AdminLayout>
          <GroupsPage />
        </AdminLayout>
      );

    case 'admin-sites':
      return (
        <AdminLayout>
          <SitesPage />
        </AdminLayout>
      );

    case 'admin-usage':
      return (
        <AdminLayout>
          <UsageLogPage />
        </AdminLayout>
      );

    case 'account':
      return <AccountPage />;

    case 'collections':
      return <CollectionsPage />;

    case 'collection': {
      const collectionId = parseNumericId(route.params.id);
      return collectionId === null ? <CollectionsPage /> : <CollectionPage collectionId={collectionId} />;
    }

    case 'admin-status':
      return (
        <AdminLayout>
          <StatusPage />
        </AdminLayout>
      );

    case 'admin-embed':
      return (
        <AdminLayout>
          <EmbedAppsPage />
        </AdminLayout>
      );

    case 'admin-sso':
      return (
        <AdminLayout>
          <SsoPage />
        </AdminLayout>
      );

    case 'admin-schedules':
      return (
        <AdminLayout>
          <SchedulesPage />
        </AdminLayout>
      );

    case 'admin-tasks':
      return (
        <AdminLayout>
          <TasksPage />
        </AdminLayout>
      );

    case 'admin-runs':
      return (
        <AdminLayout>
          <RunsPage />
        </AdminLayout>
      );

    default:
      return <Explore projectId={null} />;
  }
}

function ServerAppContent(): ReactElement {
  const { me, loading, unreachable, signIn } = useSession();
  const route = useRoute();
  const [ssoProviders, setSsoProviders] = useState<SsoProvider[]>([]);

  useEffect(() => {
    if (me !== null) {
      return;
    }
    Promise.resolve()
      .then(() => serverApi.ssoProviders())
      .then(setSsoProviders)
      .catch(() => setSsoProviders([]));
  }, [me]);

  if (loading) {
    return (
      <div className="srv-loading" role="status">
        {unreachable ? 'The ChartLane server is not reachable. Trying again...' : 'Loading...'}
      </div>
    );
  }

  // Tableau-style embed URL on the ordinary view route: #/workbooks/<id>/v/<view>?:embed=y&:toolbar=no ...
  if (route.name === 'workbook' && route.query.get(':embed') === 'y' && route.params.view) {
    const viewWorkbookId = parseNumericId(route.params.id);
    if (viewWorkbookId !== null) {
      return (
        <EmbedRoute workbookId={viewWorkbookId} view={route.params.view} query={route.query} />
      );
    }
  }

  if (route.name === 'embed') {
    const embedWorkbookId = parseNumericId(route.params.workbookId);
    if (embedWorkbookId !== null) {
      return (
        <EmbedRoute
          workbookId={embedWorkbookId}
          view={route.params.view}
          query={route.query}
        />
      );
    }
  }

  if (me !== null && route.name === 'signin') {
    const back = route.query.get('return');
    // Only same-site paths, so a crafted link cannot send people elsewhere.
    if (back && back.startsWith('/') && !back.startsWith('//')) {
      window.location.assign(back);
    }
  }

  if (me === null) {
    return (
      <SignIn
        onSignIn={signIn}
        ssoProviders={ssoProviders.map((provider) => {
          const back = peekRememberedRoute();
          return back === null
            ? provider
            : { ...provider, loginUrl: `${provider.loginUrl}?next=${encodeURIComponent(`/server${back}`)}` };
        })}
        ssoError={route.name === 'signin' ? route.query.get('sso_error') : null}
      />
    );
  }

  const page = pageForRoute(route);

  if (route.name === 'render') {
    return page;
  }

  return <Shell>{page}</Shell>;
}

export function ServerApp(): ReactElement {
  useEffect(() => {
    document.body.classList.add('srv-body');
    return () => {
      document.body.classList.remove('srv-body');
    };
  }, []);

  return (
    <SessionProvider>
      <ToastProvider>
        <ServerAppContent />
      </ToastProvider>
    </SessionProvider>
  );
}
