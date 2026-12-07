// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';

import {
  buildEmbedUrl,
  filtersToRenderJson,
  parseEmbedQuery,
} from './embedUrl';
import type { EmbedFilter, EmbedOptions } from './embedUrl';

function parseBuiltUrl(url: string): EmbedOptions {
  const queryStart = url.indexOf('?');
  const query = queryStart === -1 ? '' : url.slice(queryStart + 1);
  return parseEmbedQuery(new URLSearchParams(query));
}

describe('parseEmbedQuery', () => {
  it('returns defaults for an empty query', () => {
    expect(parseEmbedQuery(new URLSearchParams())).toEqual({
      showVizHome: true,
      refresh: false,
      toolbar: 'top',
      tabs: true,
      device: null,
      filters: [],
      params: {},
    });
  });

  it('parses valid display options', () => {
    expect(
      parseEmbedQuery(
        new URLSearchParams(':toolbar=no&:tabs=no&:device=phone'),
      ),
    ).toEqual({
      showVizHome: true,
      refresh: false,
      toolbar: 'no',
      tabs: false,
      device: 'phone',
      filters: [],
      params: {},
    });
  });

  it('falls back to defaults for invalid options and ignores unknown options', () => {
    expect(
      parseEmbedQuery(
        new URLSearchParams(
          ':toolbar=sideways&:tabs=off&:device=watch&:future=value',
        ),
      ),
    ).toEqual({
      showVizHome: true,
      refresh: false,
      toolbar: 'top',
      tabs: true,
      device: null,
      filters: [],
      params: {},
    });
  });

  it('parses filters, excludes, and parameters', () => {
    const query = new URLSearchParams();
    query.append('Region', ' West, ,East,, North ');
    query.append('!Product', ' A , B ');
    query.append('Empty', ' , ');
    query.append('p.Metric', ' Sales, Gross ');
    query.append('p.Empty', '');
    query.append(':unknown', 'ignored');

    expect(parseEmbedQuery(query)).toEqual({
      showVizHome: true,
      refresh: false,
      toolbar: 'top',
      tabs: true,
      device: null,
      filters: [
        { field: 'Region', values: ['West', 'East', 'North'], exclude: false },
        { field: 'Product', values: ['A', 'B'], exclude: true },
        { field: 'Empty', values: [], exclude: false },
      ],
      params: {
        Metric: ' Sales, Gross ',
        Empty: '',
      },
    });
  });
});

describe('buildEmbedUrl', () => {
  it('omits the query for defaults and round-trips default options', () => {
    const options: EmbedOptions = {
      toolbar: 'top',
      tabs: true,
      device: null,
      filters: [],
      params: {},
      showVizHome: true,
      refresh: false,
    };
    const url = buildEmbedUrl(
      'https://chartlane.example',
      7,
      'Overview',
      options,
    );

    expect(url).toBe('https://chartlane.example/server#/embed/7/Overview');
    expect(parseBuiltUrl(url)).toEqual(options);
  });

  it('round-trips non-default options, excludes, filters, and params', () => {
    const options: EmbedOptions = {
      toolbar: 'no',
      tabs: false,
      device: 'phone',
      filters: [
        { field: 'Region', values: ['West', 'East'], exclude: true },
      ],
      params: { Metric: 'Sales Amount' },
      showVizHome: true,
      refresh: false,
    };
    const url = buildEmbedUrl('https://chartlane.example', 9, 'Detail', options);

    expect(url).toBe(
      'https://chartlane.example/server#/embed/9/Detail' +
        '?:toolbar=no&:tabs=no&:device=phone' +
        '&!Region=West,East&p.Metric=Sales%20Amount',
    );
    expect(parseBuiltUrl(url)).toEqual(options);
  });

  it('uses defaults for omitted partial options', () => {
    const url = buildEmbedUrl('https://chartlane.example', 4, 'View', {
      toolbar: 'bottom',
    });

    expect(url).toBe(
      'https://chartlane.example/server#/embed/4/View?:toolbar=bottom',
    );
    expect(parseBuiltUrl(url)).toEqual({
      showVizHome: true,
      refresh: false,
      toolbar: 'bottom',
      tabs: true,
      device: null,
      filters: [],
      params: {},
    });
  });

  it('encodes spaces and commas in view, field, and parameter names', () => {
    const options: EmbedOptions = {
      toolbar: 'top',
      tabs: true,
      device: null,
      filters: [
        {
          field: 'Region, West Coast',
          values: ['New York', 'Los Angeles'],
          exclude: false,
        },
      ],
      params: { 'Target, Gross Margin': '10 %' },
      showVizHome: true,
      refresh: false,
    };
    const url = buildEmbedUrl(
      'https://chartlane.example',
      12,
      'Sales / Overview, West',
      options,
    );

    expect(url).toBe(
      'https://chartlane.example/server#/embed/12/Sales%20%2F%20Overview%2C%20West' +
        '?Region%2C%20West%20Coast=New%20York,Los%20Angeles' +
        '&p.Target%2C%20Gross%20Margin=10%20%25',
    );
    expect(parseBuiltUrl(url)).toEqual(options);
  });
});

describe('filtersToRenderJson', () => {
  it('serializes the RenderPage filters prop format', () => {
    const filters: EmbedFilter[] = [
      { field: 'Region', values: ['West', 'East'], exclude: false },
      { field: 'Product', values: ['Coffee'], exclude: true },
    ];

    expect(filtersToRenderJson(filters)).toBe(
      '[{"field":"Region","values":["West","East"],"exclude":false},' +
        '{"field":"Product","values":["Coffee"],"exclude":true}]',
    );
    expect(JSON.parse(filtersToRenderJson(filters))).toEqual(filters);
  });
});


describe('Tableau URL options', () => {
  it('reads :showVizHome and :refresh and writes them back', () => {
    const q = new URLSearchParams(':embed=y&:showVizHome=no&:refresh=yes&:toolbar=no&:tabs=no');
    const options = parseEmbedQuery(q);
    expect(options).toMatchObject({ showVizHome: false, refresh: true, toolbar: 'no', tabs: false });
    expect(buildEmbedUrl('https://t.example', 4, 'Sales', { showVizHome: false, refresh: true })).toContain(':showVizHome=no&:refresh=yes');
    expect(parseEmbedQuery(new URLSearchParams(':refresh=no')).refresh).toBe(false);
  });
});
