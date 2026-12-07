// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { relativeTime } from './ContentCard';
import { ContentGrid } from './ContentGrid';
import type { DatasourceSummary, WorkbookSummary } from '../types';

vi.mock('../serverApi', () => ({ serverApi: {} }));

const workbook: WorkbookSummary = {
  id: 7,
  name: 'Revenue',
  description: 'Monthly revenue',
  projectId: 2,
  projectPath: 'Finance / Reports',
  ownerId: 3,
  ownerName: 'Ada Lovelace',
  updatedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  currentRevision: 4,
  tags: ['finance'],
  viewCount: 12,
  favorite: false,
  thumbnailUrl: '/thumbs/revenue.png',
};

const datasource: DatasourceSummary = {
  ...workbook,
  id: 8,
  name: 'Warehouse',
  projectPath: 'Finance / Data',
  ownerName: 'Grace Hopper',
  favorite: true,
  thumbnailUrl: '/thumbs/warehouse.png',
  connectionType: 'postgresql',
  certified: true,
  certificationNote: 'Approved',
};

it('formats relative update times', () => {
  const now = Date.parse('2025-03-01T12:00:00.000Z');
  expect(relativeTime('2025-03-01T11:59:30.000Z', now)).toBe('just now');
  expect(relativeTime('2025-03-01T11:59:00.000Z', now)).toBe('1 minute ago');
  expect(relativeTime('2025-03-01T09:00:00.000Z', now)).toBe('3 hours ago');
  expect(relativeTime('2025-02-27T12:00:00.000Z', now)).toBe('2 days ago');
});

it('renders a grid card with metadata, certification and favorite state', () => {
  render(
    <ContentGrid
      items={[{ kind: 'datasources', item: datasource }]}
      view="grid"
      onOpen={vi.fn()}
      onToggleFavorite={vi.fn()}
      emptyMessage="No items"
    />,
  );

  expect(screen.getByTestId('content-grid')).toHaveClass('srv-content-grid-cards');
  expect(screen.getByAltText('')).toHaveAttribute('src', datasource.thumbnailUrl);
  expect(screen.getByText('Warehouse')).toBeInTheDocument();
  expect(screen.getByText('Finance / Data')).toBeInTheDocument();
  expect(screen.getByText('Grace Hopper')).toBeInTheDocument();
  expect(screen.getByText('Updated 3 hours ago')).toBeInTheDocument();
  expect(screen.getByText('Certified')).toBeInTheDocument();
  expect(screen.getByTestId('fav-toggle')).toHaveAttribute('aria-pressed', 'true');
});

it('opens content and toggles its favorite without opening it again', () => {
  const onOpen = vi.fn();
  const onToggleFavorite = vi.fn();
  render(
    <ContentGrid
      items={[{ kind: 'workbooks', item: workbook }]}
      view="grid"
      onOpen={onOpen}
      onToggleFavorite={onToggleFavorite}
      emptyMessage="No items"
    />,
  );

  fireEvent.click(screen.getByText('Revenue'));
  expect(onOpen).toHaveBeenCalledWith('workbooks', 7);
  expect(screen.getByTestId('fav-toggle')).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(screen.getByTestId('fav-toggle'));
  expect(onToggleFavorite).toHaveBeenCalledWith('workbooks', 7);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('renders the same content as a list table', () => {
  const onOpen = vi.fn();
  render(
    <ContentGrid
      items={[{ kind: 'workbooks', item: workbook }]}
      view="list"
      onOpen={onOpen}
      onToggleFavorite={vi.fn()}
      emptyMessage="No items"
    />,
  );

  expect(screen.getByRole('table')).toHaveClass('srv-table');
  expect(screen.getByAltText('')).toHaveAttribute('src', workbook.thumbnailUrl);
  expect(screen.getByText('Finance / Reports')).toBeInTheDocument();
  expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
  expect(screen.getByText('Updated 3 hours ago')).toBeInTheDocument();
  expect(screen.queryByText('Certified')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Open Revenue' }));
  expect(onOpen).toHaveBeenCalledWith('workbooks', 7);
});

it('shows the empty message without rendering a table', () => {
  render(
    <ContentGrid
      items={[]}
      view="list"
      onOpen={vi.fn()}
      onToggleFavorite={vi.fn()}
      emptyMessage="Nothing to show"
    />,
  );

  expect(screen.getByTestId('content-grid')).toHaveTextContent('Nothing to show');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByTestId('fav-toggle')).not.toBeInTheDocument();
});
