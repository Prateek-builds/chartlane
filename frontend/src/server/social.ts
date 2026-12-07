// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { qs, request } from './core';
import type {
  Comment,
  CreateCustomViewRequest,
  CustomView,
  Favorite,
  ItemType,
  RecentItem,
  SearchResult,
} from './types';

export const socialApi = {
  favorites(): Promise<Favorite[]> {
    return request<Favorite[]>('GET', '/favorites');
  },

  addFavorite(type: ItemType, id: number): Promise<void> {
    return request<void>('PUT', `/favorites/${type}/${id}`);
  },

  removeFavorite(type: ItemType, id: number): Promise<void> {
    return request<void>('DELETE', `/favorites/${type}/${id}`);
  },

  recents(limit?: number): Promise<RecentItem[]> {
    return request<RecentItem[]>('GET', `/recents${qs({ limit })}`);
  },

  logView(type: ItemType, id: number): Promise<void> {
    return request<void>('POST', '/usage', {
      itemType: type,
      itemId: id,
      action: 'view',
    });
  },

  search(q: string, types?: string[]): Promise<SearchResult[]> {
    return request<SearchResult[]>(
      'GET',
      `/search${qs({ q, types: types?.join(',') })}`,
    );
  },

  customViews(workbookId: number): Promise<CustomView[]> {
    return request<CustomView[]>(
      'GET',
      `/workbooks/${workbookId}/custom-views`,
    );
  },

  createCustomView(
    workbookId: number,
    body: CreateCustomViewRequest,
  ): Promise<CustomView> {
    return request<CustomView>(
      'POST',
      `/workbooks/${workbookId}/custom-views`,
      body,
    );
  },

  updateCustomView(
    id: number,
    patch: { name?: string; shared?: boolean; isDefault?: boolean; state?: Record<string, unknown> },
  ): Promise<CustomView> {
    return request<CustomView>('PATCH', `/custom-views/${id}`, patch);
  },

  deleteCustomView(id: number): Promise<void> {
    return request<void>('DELETE', `/custom-views/${id}`);
  },

  comments(workbookId: number, viewName?: string): Promise<Comment[]> {
    return request<Comment[]>(
      'GET',
      `/workbooks/${workbookId}/comments${qs({ viewName })}`,
    );
  },

  addComment(
    workbookId: number,
    body: string,
    viewName?: string,
  ): Promise<Comment> {
    return request<Comment>('POST', `/workbooks/${workbookId}/comments`, {
      body,
      viewName,
    });
  },

  deleteComment(id: number): Promise<void> {
    return request<void>('DELETE', `/comments/${id}`);
  },
};
