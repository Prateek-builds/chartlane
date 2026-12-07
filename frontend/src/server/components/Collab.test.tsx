// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { Comment, CustomView } from '../types';
import { Comments } from './Comments';
import { CustomViews } from './CustomViews';

vi.mock('../serverApi', () => ({
  serverApi: {
    comments: vi.fn(),
    addComment: vi.fn(),
    deleteComment: vi.fn(),
    customViews: vi.fn(),
    createCustomView: vi.fn(),
    deleteCustomView: vi.fn(),
  },
}));

const api = vi.mocked(serverApi);
const comment: Comment = {
  id: 1,
  workbookId: 7,
  viewName: 'Sheet 1',
  userId: 10,
  userName: 'Ada',
  body: 'Hello <b>team</b>',
  createdAt: new Date().toISOString(),
};
const otherComment: Comment = {
  ...comment,
  id: 2,
  userId: 11,
  userName: 'Grace',
  body: 'Another comment',
};
const view: CustomView = {
  id: 1,
  workbookId: 7,
  ownerId: 10,
  name: 'Mine',
  viewName: 'Sheet 1',
  state: { filter: 'West' },
  shared: true,
  createdAt: comment.createdAt,
};
const otherView: CustomView = {
  ...view,
  id: 2,
  ownerId: 11,
  name: 'Theirs',
  shared: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  api.comments.mockResolvedValue([]);
  api.customViews.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe('Comments', () => {
  it('shows the permission message without loading comments', () => {
    render(
      <Comments
        workbookId={7}
        canView={false}
        canAdd
        currentUserId={10}
        isAdmin={false}
      />,
    );

    expect(screen.getByTestId('comments-panel')).toHaveTextContent(
      'You do not have permission to view comments',
    );
    expect(api.comments).not.toHaveBeenCalled();
    expect(screen.queryByTestId('comment-input')).not.toBeInTheDocument();
  });

  it('renders plain text and lets a user delete only their own comment', async () => {
    api.comments.mockResolvedValue([comment, otherComment]);
    render(
      <Comments
        workbookId={7}
        viewName="Sheet 1"
        canView
        canAdd={false}
        currentUserId={10}
        isAdmin={false}
      />,
    );

    const row = await screen.findByTestId('comment-1');
    expect(row).toHaveTextContent('Ada');
    expect(row).toHaveTextContent('Hello <b>team</b>');
    expect(row).toHaveTextContent('just now');
    expect(row.querySelector('b')).toBeNull();
    expect(screen.queryByTestId('comment-delete-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('comment-delete-1'));
    await waitFor(() => expect(api.deleteComment).toHaveBeenCalledWith(1));
    await waitFor(() =>
      expect(screen.queryByTestId('comment-1')).not.toBeInTheDocument(),
    );
  });

  it('lets an administrator delete another user comment', async () => {
    api.comments.mockResolvedValue([otherComment]);
    render(
      <Comments
        workbookId={7}
        canView
        canAdd={false}
        currentUserId={10}
        isAdmin
      />,
    );

    await screen.findByTestId('comment-2');
    fireEvent.click(screen.getByTestId('comment-delete-2'));
    await waitFor(() =>
      expect(screen.queryByTestId('comment-2')).not.toBeInTheDocument(),
    );
    expect(api.deleteComment).toHaveBeenCalledWith(2);
  });

  it('posts a trimmed comment and reloads the list', async () => {
    const posted = { ...comment, id: 3, body: 'Ship it' };
    api.comments.mockResolvedValueOnce([]).mockResolvedValueOnce([posted]);
    render(
      <Comments
        workbookId={7}
        viewName="Sheet 1"
        canView
        canAdd
        currentUserId={10}
        isAdmin={false}
      />,
    );

    await screen.findByText('No comments yet.');
    const input = screen.getByTestId('comment-input');
    fireEvent.change(input, { target: { value: '  Ship it  ' } });
    fireEvent.click(screen.getByTestId('comment-post'));

    await waitFor(() =>
      expect(api.addComment).toHaveBeenCalledWith(7, 'Ship it', 'Sheet 1'),
    );
    await screen.findByTestId('comment-3');
    expect(api.comments).toHaveBeenCalledTimes(2);
    expect(input).toHaveValue('');
  });
});

describe('CustomViews', () => {
  it('filters views, applies one and restricts deletion to the owner', async () => {
    api.customViews.mockResolvedValue([
      view,
      otherView,
      { ...otherView, id: 3, viewName: 'Sheet 2' },
    ]);
    const onApply = vi.fn();
    render(
      <CustomViews
        workbookId={7}
        viewName="Sheet 1"
        getState={() => ({})}
        currentUserId={10}
        onApply={onApply}
      />,
    );

    const row = await screen.findByTestId('custom-view-1');
    expect(row).toHaveTextContent('Mine');
    expect(row).toHaveTextContent('Shared');
    expect(screen.getByTestId('custom-view-2')).toHaveTextContent('Theirs');
    expect(screen.queryByTestId('custom-view-3')).not.toBeInTheDocument();
    expect(screen.queryByTestId('custom-view-delete-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('custom-view-apply-1'));
    expect(onApply).toHaveBeenCalledWith(view);
    fireEvent.click(screen.getByTestId('custom-view-delete-1'));
    // Deleting asks first (Delete custom view?): nothing happens until it is confirmed.
    expect(await screen.findByText('Delete custom view?')).toBeInTheDocument();
    expect(api.deleteCustomView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('confirm-cancel'));
    expect(screen.queryByText('Delete custom view?')).not.toBeInTheDocument();
    expect(screen.getByTestId('custom-view-1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('custom-view-delete-1'));
    fireEvent.click(await screen.findByTestId('confirm-ok'));
    await waitFor(() =>
      expect(screen.queryByTestId('custom-view-1')).not.toBeInTheDocument(),
    );
    expect(api.deleteCustomView).toHaveBeenCalledWith(1);
  });

  it('saves the current state and reloads custom views', async () => {
    const state: Record<string, unknown> = { filter: 'West', zoom: 2 };
    const getState = vi.fn(() => state);
    const saved = { ...view, id: 4, name: 'Executive', state, shared: true };
    api.customViews.mockResolvedValueOnce([]).mockResolvedValueOnce([saved]);
    render(
      <CustomViews
        workbookId={7}
        viewName="Sheet 1"
        getState={getState}
        currentUserId={10}
        onApply={vi.fn()}
      />,
    );

    await screen.findByText('No custom views for this view.');
    const name = screen.getByTestId('custom-view-name');
    const shared = screen.getByTestId('custom-view-shared');
    fireEvent.change(name, { target: { value: '  Executive  ' } });
    fireEvent.click(shared);
    fireEvent.click(screen.getByTestId('custom-view-save'));

    await waitFor(() =>
      expect(api.createCustomView).toHaveBeenCalledWith(7, {
        name: 'Executive',
        viewName: 'Sheet 1',
        state,
        shared: true,
      }),
    );
    expect(getState).toHaveBeenCalledTimes(1);
    await screen.findByTestId('custom-view-4');
    expect(api.customViews).toHaveBeenCalledTimes(2);
    expect(name).toHaveValue('');
    expect(shared).not.toBeChecked();
  });
});
