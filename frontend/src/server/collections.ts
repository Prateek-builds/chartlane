// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { request } from './core';

export interface CollectionItemRow {
  itemType: 'workbook' | 'datasource';
  itemId: number;
  name: string;
  projectPath: string;
  thumbnailUrl: string;
}

export interface CollectionSummary {
  id: number;
  name: string;
  description: string;
  shared: boolean;
  ownerId: number;
  ownerName: string;
  itemCount: number;
  mine: boolean;
  createdAt: string;
}

export interface CollectionDetail extends CollectionSummary {
  items: CollectionItemRow[];
  hiddenCount: number;
}

export const collectionsApi = {
  collections(): Promise<CollectionSummary[]> {
    return request<CollectionSummary[]>('GET', '/collections');
  },

  createCollection(body: { name: string; description?: string; shared?: boolean }): Promise<CollectionSummary> {
    return request<CollectionSummary>('POST', '/collections', body);
  },

  getCollection(id: number): Promise<CollectionDetail> {
    return request<CollectionDetail>('GET', `/collections/${id}`);
  },

  updateCollection(id: number, patch: { name?: string; description?: string; shared?: boolean }): Promise<CollectionSummary> {
    return request<CollectionSummary>('PATCH', `/collections/${id}`, patch);
  },

  deleteCollection(id: number): Promise<void> {
    return request<void>('DELETE', `/collections/${id}`);
  },

  addToCollection(id: number, itemType: 'workbook' | 'datasource', itemId: number): Promise<CollectionDetail> {
    return request<CollectionDetail>('POST', `/collections/${id}/items`, { itemType, itemId });
  },

  removeFromCollection(id: number, itemType: string, itemId: number): Promise<CollectionDetail> {
    return request<CollectionDetail>('DELETE', `/collections/${id}/items/${itemType}/${itemId}`);
  },
};
