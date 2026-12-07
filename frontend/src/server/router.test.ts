// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { navigate, parseHash, routeHref, useRoute } from './router';

interface RoundTripCase {
  name: string;
  hash: string;
  params?: Record<string, string | number>;
  query?: Record<string, string>;
  expectedParams: Record<string, string>;
}

const roundTripCases: RoundTripCase[] = [
  {
    name: 'signin',
    hash: '#/signin',
    expectedParams: {},
  },
  {
    name: 'explore',
    hash: '#/explore',
    expectedParams: {},
  },
  {
    name: 'explore',
    hash: '#/explore/p/12',
    params: { projectId: 12 },
    expectedParams: { projectId: '12' },
  },
  {
    name: 'favorites',
    hash: '#/favorites',
    expectedParams: {},
  },
  {
    name: 'recents',
    hash: '#/recents',
    expectedParams: {},
  },
  {
    name: 'search',
    hash: '#/search?q=workbook',
    query: { q: 'workbook' },
    expectedParams: {},
  },
  {
    name: 'workbook',
    hash: '#/workbooks/5',
    params: { id: 5 },
    expectedParams: { id: '5' },
  },
  {
    name: 'workbook',
    hash: '#/workbooks/5/v/Sheet%201',
    params: { id: 5, view: 'Sheet 1' },
    expectedParams: { id: '5', view: 'Sheet 1' },
  },
  {
    name: 'datasource',
    hash: '#/datasources/8',
    params: { id: 8 },
    expectedParams: { id: '8' },
  },
  {
    name: 'admin-users',
    hash: '#/admin/users',
    expectedParams: {},
  },
  {
    name: 'admin-groups',
    hash: '#/admin/groups',
    expectedParams: {},
  },
  {
    name: 'admin-sites',
    hash: '#/admin/sites',
    expectedParams: {},
  },
  {
    name: 'admin-usage',
    hash: '#/admin/usage',
    expectedParams: {},
  },
];

describe('server hash router', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  afterEach(() => {
    cleanup();
    window.location.hash = '';
  });

  for (const testCase of roundTripCases) {
    it(`round trips ${testCase.hash}`, () => {
      const href = routeHref(testCase.name, testCase.params, testCase.query);
      expect(href).toBe(testCase.hash);

      const route = parseHash(href);
      expect(route.name).toBe(testCase.name);
      expect(route.params).toEqual(testCase.expectedParams);
      expect(route.query.toString()).toBe(
        new URLSearchParams(testCase.query ?? {}).toString(),
      );
    });
  }

  it('decodes view names and parses query parameters', () => {
    const route = parseHash(
      '#/workbooks/7/v/Sheet%201%20%26%20Dashboards?from=recent',
    );

    expect(route.name).toBe('workbook');
    expect(route.params).toEqual({
      id: '7',
      view: 'Sheet 1 & Dashboards',
    });
    expect(route.query.get('from')).toBe('recent');
  });

  it('encodes and decodes search query values', () => {
    const href = routeHref(
      'search',
      undefined,
      { q: 'sales & marketing' },
    );

    expect(href).toBe('#/search?q=sales+%26+marketing');
    expect(parseHash(href).query.get('q')).toBe('sales & marketing');
  });

  it('falls back to explore for empty and unknown hashes', () => {
    for (const hash of ['', '#', '#/', '#/unknown', '#/admin']) {
      const route = parseHash(hash);
      expect(route.name).toBe('explore');
      expect(route.params).toEqual({});
      expect(route.query).toBeInstanceOf(URLSearchParams);
    }
  });

  it('navigate accepts paths with or without a leading hash', () => {
    navigate('/favorites');
    expect(window.location.hash).toBe('#/favorites');

    navigate('#/recents');
    expect(window.location.hash).toBe('#/recents');

    navigate('explore');
    expect(window.location.hash).toBe('#/explore');
  });

  it('useRoute reads the current hash and updates on hashchange', () => {
    window.location.hash = '#/favorites';
    const { result } = renderHook(() => useRoute());

    expect(result.current.name).toBe('favorites');
    expect(result.current.params).toEqual({});

    act(() => {
      window.location.hash = '#/workbooks/9/v/Sheet%201';
      window.dispatchEvent(new Event('hashchange'));
    });

    expect(result.current.name).toBe('workbook');
    expect(result.current.params).toEqual({
      id: '9',
      view: 'Sheet 1',
    });
  });
});
