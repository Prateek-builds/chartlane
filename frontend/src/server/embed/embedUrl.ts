// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type EmbedToolbar = 'top' | 'bottom' | 'no';
export type EmbedDevice = 'desktop' | 'tablet' | 'phone';

export interface EmbedFilter {
  field: string;
  values: string[];
  exclude: boolean;
}

export interface EmbedOptions {
  toolbar: EmbedToolbar;
  tabs: boolean;
  device: EmbedDevice | null;
  filters: EmbedFilter[];
  params: Record<string, string>;
  /** `:showVizHome=no` hides the link back to the workbook page. */
  showVizHome: boolean;
  /** `:refresh=yes` loads the view fresh (no reuse of an earlier render). */
  refresh: boolean;
}

function isEmbedToolbar(value: unknown): value is EmbedToolbar {
  return value === 'top' || value === 'bottom' || value === 'no';
}

function isEmbedDevice(value: unknown): value is EmbedDevice {
  return value === 'desktop' || value === 'tablet' || value === 'phone';
}

export function parseEmbedQuery(q: URLSearchParams): EmbedOptions {
  const toolbarValue = q.get(':toolbar');
  const deviceValue = q.get(':device');
  const filters: EmbedFilter[] = [];
  const paramEntries: Array<[string, string]> = [];

  q.forEach((value, key) => {
    if (key.startsWith(':')) {
      return;
    }

    if (key.startsWith('p.')) {
      paramEntries.push([key.slice(2), value]);
      return;
    }

    const exclude = key.startsWith('!');
    const field = exclude ? key.slice(1) : key;
    const values = value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    filters.push({ field, values, exclude });
  });

  return {
    // Tableau also writes :toolbar=yes for the default toolbar
    toolbar: isEmbedToolbar(toolbarValue) ? toolbarValue : 'top',
    tabs: q.get(':tabs') !== 'no',
    showVizHome: q.get(':showVizHome') !== 'no',
    refresh: q.get(':refresh') === 'yes',
    device: isEmbedDevice(deviceValue) ? deviceValue : null,
    filters,
    params: Object.fromEntries(paramEntries),
  };
}

export function buildEmbedUrl(
  origin: string,
  workbookId: number,
  view: string,
  o?: Partial<EmbedOptions>,
): string {
  const requestedToolbar: unknown = o?.toolbar;
  const requestedTabs: unknown = o?.tabs;
  const requestedDevice: unknown = o?.device;

  const toolbar = isEmbedToolbar(requestedToolbar) ? requestedToolbar : 'top';
  const tabs = typeof requestedTabs === 'boolean' ? requestedTabs : true;
  const device = isEmbedDevice(requestedDevice) ? requestedDevice : null;
  const filters = o?.filters ?? [];
  const params = o?.params ?? {};
  const queryParts: string[] = [];
  if (o?.showVizHome === false) {
    queryParts.push(':showVizHome=no');
  }
  if (o?.refresh === true) {
    queryParts.push(':refresh=yes');
  }

  if (toolbar !== 'top') {
    queryParts.push(`:toolbar=${encodeURIComponent(toolbar)}`);
  }
  if (!tabs) {
    queryParts.push(':tabs=no');
  }
  if (device !== null) {
    queryParts.push(`:device=${encodeURIComponent(device)}`);
  }

  for (const filter of filters) {
    const prefix = filter.exclude ? '!' : '';
    const key = `${prefix}${encodeURIComponent(filter.field)}`;
    const value = filter.values.map((item) => encodeURIComponent(item)).join(',');
    queryParts.push(`${key}=${value}`);
  }

  for (const [name, value] of Object.entries(params)) {
    queryParts.push(`p.${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  }

  const query = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  return `${origin}/server#/embed/${workbookId}/${encodeURIComponent(view)}${query}`;
}

export function filtersToRenderJson(filters: EmbedFilter[]): string {
  return JSON.stringify(
    filters.map((filter) => ({
      field: filter.field,
      values: [...filter.values],
      exclude: filter.exclude,
    })),
  );
}
