// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';

export type Route = {
  name: string;
  params: Record<string, string>;
  query: URLSearchParams;
};

function makeRoute(
  name: string,
  params: Record<string, string>,
  query: URLSearchParams,
): Route {
  return { name, params, query };
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function parseHash(hash: string): Route {
  const withoutHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryStart = withoutHash.indexOf('?');
  const rawPath = queryStart >= 0 ? withoutHash.slice(0, queryStart) : withoutHash;
  const rawQuery = queryStart >= 0 ? withoutHash.slice(queryStart + 1) : '';
  const query = new URLSearchParams(rawQuery);
  const fallback = () => makeRoute('explore', {}, query);

  const path = rawPath.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!path) {
    return fallback();
  }

  const segments: string[] = [];
  for (const encodedSegment of path.split('/')) {
    const segment = decodeSegment(encodedSegment);
    if (segment === null) {
      return fallback();
    }
    segments.push(segment);
  }

  const [root, ...rest] = segments;

  switch (root) {
    case 'signin':
      if (rest.length === 0) {
        return makeRoute('signin', {}, query);
      }
      break;

    case 'explore':
      if (rest.length === 0) {
        return makeRoute('explore', {}, query);
      }
      if (rest.length === 2 && rest[0] === 'p') {
        return makeRoute('explore', { projectId: rest[1] }, query);
      }
      break;

    case 'favorites':
      if (rest.length === 0) {
        return makeRoute('favorites', {}, query);
      }
      break;

    case 'recents':
      if (rest.length === 0) {
        return makeRoute('recents', {}, query);
      }
      break;

    case 'account':
      if (rest.length === 0) {
        return makeRoute('account', {}, query);
      }
      break;

    case 'subscriptions':
      if (rest.length === 0) {
        return makeRoute('subscriptions', {}, query);
      }
      break;

    case 'catalog':
      if (rest.length === 0) {
        return makeRoute('catalog', {}, query);
      }
      break;

    case 'collections':
      if (rest.length === 0) {
        return makeRoute('collections', {}, query);
      }
      if (rest.length === 1) {
        return makeRoute('collection', { id: rest[0] }, query);
      }
      break;

    case 'search':
      if (rest.length === 0) {
        return makeRoute('search', {}, query);
      }
      break;

    case 'workbooks':
      if (rest.length === 1) {
        return makeRoute('workbook', { id: rest[0] }, query);
      }
      if (rest.length === 3 && rest[1] === 'v') {
        return makeRoute(
          'workbook',
          { id: rest[0], view: rest[2] },
          query,
        );
      }
      break;

    case 'datasources':
      if (rest.length === 1) {
        return makeRoute('datasource', { id: rest[0] }, query);
      }
      break;

    case 'render':
      if (rest.length === 2) {
        return makeRoute(
          'render',
          { workbookId: rest[0], view: rest[1] },
          query,
        );
      }
      break;

    case 'embed':
      if (rest.length === 2) {
        return makeRoute(
          'embed',
          { workbookId: rest[0], view: rest[1] },
          query,
        );
      }
      break;

    case 'jobs':
      if (rest.length === 1) {
        switch (rest[0]) {
          case 'schedules':
            return makeRoute('admin-schedules', {}, query);
          case 'tasks':
            return makeRoute('admin-tasks', {}, query);
          case 'runs':
            return makeRoute('admin-runs', {}, query);
        }
      }
      break;

    case 'admin':
      if (rest.length === 1) {
        switch (rest[0]) {
          case 'users':
            return makeRoute('admin-users', {}, query);
          case 'groups':
            return makeRoute('admin-groups', {}, query);
          case 'sites':
            return makeRoute('admin-sites', {}, query);
          case 'usage':
            return makeRoute('admin-usage', {}, query);
          case 'sso':
            return makeRoute('admin-sso', {}, query);
          case 'embed':
            return makeRoute('admin-embed', {}, query);
          case 'status':
            return makeRoute('admin-status', {}, query);
        }
      }
      break;
  }

  return fallback();
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseHash(window.location.hash),
  );

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(parseHash(window.location.hash));
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  return route;
}

export function navigate(path: string): void {
  const normalizedPath = path.startsWith('#')
    ? path
    : path.startsWith('/')
      ? `#${path}`
      : `#/${path}`;

  window.location.hash = normalizedPath;
}

function encodeParam(value: string | number): string {
  return encodeURIComponent(String(value));
}

function appendQuery(path: string, query: Record<string, string>): string {
  const queryString = new URLSearchParams(query).toString();
  return `#${path}${queryString ? `?${queryString}` : ''}`;
}

export function routeHref(
  name: string,
  params: Record<string, string | number> = {},
  query: Record<string, string> = {},
): string {
  let path = '/explore';

  switch (name) {
    case 'signin':
      path = '/signin';
      break;

    case 'explore': {
      const projectId = params.projectId;
      if (projectId !== undefined && projectId !== null) {
        path = `/explore/p/${encodeParam(projectId)}`;
      }
      break;
    }

    case 'favorites':
      path = '/favorites';
      break;

    case 'recents':
      path = '/recents';
      break;

    case 'subscriptions':
      path = '/subscriptions';
      break;

    case 'account':
      path = '/account';
      break;

    case 'catalog':
      path = '/catalog';
      break;

    case 'collections':
      path = '/collections';
      break;

    case 'collection':
      path = `/collections/${encodeParam(params.id)}`;
      break;

    case 'search':
      path = '/search';
      break;

    case 'workbook': {
      const id = params.id;
      if (id !== undefined && id !== null) {
        path = `/workbooks/${encodeParam(id)}`;
        const view = params.view;
        if (view !== undefined && view !== null) {
          path += `/v/${encodeParam(view)}`;
        }
      }
      break;
    }

    case 'datasource': {
      const id = params.id;
      if (id !== undefined && id !== null) {
        path = `/datasources/${encodeParam(id)}`;
      }
      break;
    }

    case 'render': {
      const workbookId = params.workbookId;
      const view = params.view;
      if (
        workbookId !== undefined &&
        workbookId !== null &&
        view !== undefined &&
        view !== null
      ) {
        path = `/render/${encodeParam(workbookId)}/${encodeParam(view)}`;
      }
      break;
    }

    case 'admin-users':
      path = '/admin/users';
      break;

    case 'admin-groups':
      path = '/admin/groups';
      break;

    case 'admin-sites':
      path = '/admin/sites';
      break;

    case 'admin-usage':
      path = '/admin/usage';
      break;

    case 'admin-sso':
      path = '/admin/sso';
      break;

    case 'admin-embed':
      path = '/admin/embed';
      break;

    case 'admin-status':
      path = '/admin/status';
      break;

    case 'embed': {
      const workbookId = params.workbookId;
      const view = params.view;
      if (
        workbookId !== undefined &&
        workbookId !== null &&
        view !== undefined &&
        view !== null
      ) {
        path = `/embed/${encodeParam(workbookId)}/${encodeParam(view)}`;
      }
      break;
    }

    case 'admin-schedules':
      path = '/jobs/schedules';
      break;

    case 'admin-tasks':
      path = '/jobs/tasks';
      break;

    case 'admin-runs':
      path = '/jobs/runs';
      break;
  }

  return appendQuery(path, query);
}
