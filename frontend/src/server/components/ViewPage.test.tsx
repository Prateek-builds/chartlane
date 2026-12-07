// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../router';
import { serverApi } from '../serverApi';
import type { CustomView, WorkbookDetail } from '../types';
import { ToastProvider } from './Toast';
import { ViewPage } from './ViewPage';

vi.mock('../serverApi', () => ({
  serverApi: {
    getWorkbook: vi.fn(),
    logView: vi.fn(),
    thumbnailUrl: vi.fn(),
    exportUrl: vi.fn(),
    viewFilters: vi.fn(),
    customViews: vi.fn(),
  },
}));
vi.mock('../session', () => ({
  useSession: () => ({ me: { user: { id: 7 }, isAdmin: false } }),
}));
vi.mock('../router', () => ({
  navigate: vi.fn(),
  useRoute: () => ({ name: 'workbook', params: {}, query: new URLSearchParams() }),
  routeHref: vi.fn(
    (name: string, params?: Record<string, string | number>) => {
      if (name === 'workbook') {
        return params?.view === undefined
          ? `#/workbooks/${params?.id}`
          : `#/workbooks/${params?.id}/views/${params.view}`;
      }
      if (name === 'explore' && params?.projectId !== undefined) {
        return `#/explore?projectId=${params.projectId}`;
      }
      return '#/explore';
    },
  ),
}));
vi.mock('./Comments', () => ({
  Comments: () => <div data-testid="comments-panel" />,
}));
vi.mock('./CustomViews', () => ({
  CustomViews: ({
    getState,
    onApply,
  }: {
    getState: () => Record<string, unknown>;
    onApply: (customView: CustomView) => void;
  }) => (
    <div data-testid="custom-views">
      <div data-testid="custom-view-state">{JSON.stringify(getState())}</div>
      <button
        type="button"
        data-testid="apply-custom-view"
        onClick={() =>
          onApply({
            id: 5,
            workbookId: 12,
            ownerId: 7,
            name: 'West only',
            viewName: 'Overview',
            state: { region: 'West' },
            shared: false,
            createdAt: '2024-01-03T00:00:00Z',
          })
        }
      >
        Apply custom view
      </button>
      <button
        type="button"
        data-testid="apply-filtered-custom-view"
        onClick={() =>
          onApply({
            id: 6,
            workbookId: 12,
            ownerId: 7,
            name: 'East only',
            viewName: 'Overview',
            state: {
              filters: [
                {
                  field: 'Region',
                  values: ['East'],
                  exclude: false,
                },
              ],
            },
            shared: false,
            createdAt: '2024-01-04T00:00:00Z',
          })
        }
      >
        Apply filtered custom view
      </button>
    </div>
  ),
}));
vi.mock('../jobs/SubscribeDialog', () => ({
  SubscribeDialog: () => <div data-testid="subscribe-dialog" />,
}));
vi.mock('../jobs/AlertDialog', () => ({
  AlertDialog: () => <div data-testid="alert-dialog" />,
}));

const detail: WorkbookDetail = {
  id: 12,
  name: 'Sales overview',
  description: 'Quarterly sales',
  projectId: 3,
  projectPath: 'Default / Sales',
  ownerId: 7,
  ownerName: 'Ada',
  updatedAt: '2024-01-02T00:00:00Z',
  currentRevision: 2,
  tags: ['sales'],
  viewCount: 2,
  favorite: false,
  thumbnailUrl: '/unused.png',
  views: [
    { name: 'Overview', kind: 'dashboard', position: 0 },
    { name: 'Details', kind: 'sheet', position: 1 },
  ],
  usesDatasources: [
    { id: 4, name: 'Orders', certified: true, accessible: true },
  ],
  capabilities: [
    'Read',
    'ExportImage',
    'ExportData',
    'ViewComments',
    'AddComment',
  ],
  revisions: 2,
};

const regionFilters = [
  { field: 'Region', values: ['East'], exclude: false },
];
const filteredOverviewSrc = `/server#/render/12/Overview?live=1&t=0&filters=${encodeURIComponent(
  JSON.stringify(regionFilters),
)}`;

const api = vi.mocked(serverApi);

function renderViewPage(viewName?: string) {
  return render(
    <ToastProvider>
      <ViewPage workbookId={12} viewName={viewName} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getWorkbook.mockResolvedValue(detail);
  api.logView.mockResolvedValue(undefined);
  api.thumbnailUrl.mockReturnValue('/workbook-thumb.png');
  api.exportUrl.mockReturnValue('/workbook-export');
  api.viewFilters.mockResolvedValue([]);
  api.customViews.mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('ViewPage', () => {
  it('renders a breadcrumb with the project path and workbook name', async () => {
    renderViewPage();

    const breadcrumb = within(await screen.findByTestId('view-breadcrumb'));
    expect(
      breadcrumb.getByRole('link', { name: 'Default / Sales' }),
    ).toHaveAttribute('href', '#/explore?projectId=3');
    expect(
      breadcrumb.getByRole('link', { name: 'Sales overview' }),
    ).toHaveAttribute('href', '#/workbooks/12');
    expect(breadcrumb.getByText('Overview').tagName).toBe('STRONG');

    await waitFor(() =>
      expect(api.logView).toHaveBeenCalledWith('workbook', 12),
    );
  });

  it('renders one tab per view and marks the selected view', async () => {
    renderViewPage('Details');

    await screen.findByTestId('view-page');
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByTestId('view-tab-Overview')).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByTestId('view-tab-Details')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('navigates to the view route when a tab is clicked', async () => {
    renderViewPage();

    fireEvent.click(await screen.findByTestId('view-tab-Details'));

    expect(navigate).toHaveBeenCalledWith('#/workbooks/12/views/Details');
  });

  it('renders the toolbar and opens SubscribeDialog from Subscribe', async () => {
    renderViewPage();

    expect(await screen.findByRole('toolbar')).toHaveAttribute(
      'aria-label',
      'View toolbar',
    );
    expect(screen.getByTestId('vt-undo')).toBeDisabled();
    expect(screen.getByTestId('vt-redo')).toBeDisabled();
    expect(screen.getByTestId('vt-pause')).toBeDisabled();
    expect(screen.getByTestId('vt-revert')).toBeEnabled();
    expect(screen.getByTestId('vt-refresh')).toBeEnabled();
    expect(screen.getByTestId('vt-share')).toBeEnabled();

    const subscribe = screen.getByTestId('vt-subscribe');
    expect(subscribe).toBeEnabled();

    fireEvent.click(subscribe);

    expect(screen.getByTestId('subscribe-dialog')).toBeInTheDocument();
  });

  it('downloads PowerPoint using the pptx export format', async () => {
    const initialUrl = window.location.href;
    // jsdom supports hash navigation, but its location.assign cannot be spied on.
    api.exportUrl.mockReturnValue('#workbook-export');

    try {
      renderViewPage();

      fireEvent.click(await screen.findByTestId('vt-download'));
      fireEvent.click(screen.getByTestId('vt-download-powerpoint'));

      expect(api.exportUrl).toHaveBeenCalledWith(12, 'Overview', 'pptx');
      expect(window.location.hash).toBe('#workbook-export');
    } finally {
      window.history.replaceState(null, '', initialUrl);
    }
  });

  it('toggles the comments and custom views side panel', async () => {
    renderViewPage();

    const commentsButton = await screen.findByTestId('vt-comments');
    expect(screen.queryByTestId('view-panel')).not.toBeInTheDocument();

    fireEvent.click(commentsButton);

    expect(screen.getByTestId('view-panel')).toBeInTheDocument();
    expect(screen.getByTestId('comments-panel')).toBeInTheDocument();
    expect(screen.getByTestId('custom-views')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Filters', level: 2 }),
    ).toBeInTheDocument();

    fireEvent.click(commentsButton);

    expect(screen.queryByTestId('view-panel')).not.toBeInTheDocument();
  });

  it('renders the live view frame and hides the loading overlay on load', async () => {
    renderViewPage();

    const frame = await screen.findByTestId('view-frame');
    expect(frame).toHaveAttribute('title', 'Overview');
    expect(frame).toHaveAttribute(
      'src',
      '/server#/render/12/Overview?live=1&t=0',
    );
    expect(screen.getByTestId('view-loading')).toHaveTextContent(
      'Loading view…',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    fireEvent.load(frame);

    expect(screen.queryByTestId('view-loading')).not.toBeInTheDocument();
  });

  it('uses the selected view in the live frame URL', async () => {
    renderViewPage('Details');

    const frame = await screen.findByTestId('view-frame');
    expect(frame).toHaveAttribute('title', 'Details');
    expect(frame).toHaveAttribute(
      'src',
      '/server#/render/12/Details?live=1&t=0',
    );
  });

  it('refreshes the workbook and remounts the frame with a new cache key', async () => {
    renderViewPage();

    const initialFrame = await screen.findByTestId('view-frame');
    fireEvent.load(initialFrame);
    expect(screen.queryByTestId('view-loading')).not.toBeInTheDocument();
    expect(api.getWorkbook).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('vt-refresh'));

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute(
        'src',
        '/server#/render/12/Overview?live=1&t=1',
      ),
    );

    const refreshedFrame = screen.getByTestId('view-frame');
    expect(refreshedFrame).not.toBe(initialFrame);
    expect(screen.getByTestId('view-loading')).toBeInTheDocument();
    expect(screen.getByTestId('view-page')).toBeInTheDocument();

    await waitFor(() => expect(api.getWorkbook).toHaveBeenCalledTimes(2));
    expect(api.getWorkbook).toHaveBeenLastCalledWith(12);

    fireEvent.load(refreshedFrame);
    expect(screen.queryByTestId('view-loading')).not.toBeInTheDocument();
  });

  it('reverts a custom view to the original view and reloads the frame', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    renderViewPage();

    fireEvent.click(await screen.findByTestId('vt-comments'));
    const initialFrame = screen.getByTestId('view-frame');

    fireEvent.click(screen.getByTestId('apply-custom-view'));

    expect(openSpy).toHaveBeenCalledWith(
      '/?server=12&view=Overview&customView=5',
      '_blank',
    );
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent(
      'View: West only',
    );
    expect(screen.getByTestId('custom-view-state')).toHaveTextContent(
      '{"filters":[]}',
    );

    fireEvent.click(screen.getByTestId('vt-revert'));

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute(
        'src',
        '/server#/render/12/Overview?live=1&t=1',
      ),
    );

    expect(screen.getByTestId('view-frame')).not.toBe(initialFrame);
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent(
      'View: Original',
    );
    expect(screen.getByTestId('custom-view-state')).toHaveTextContent(
      '{"filters":[]}',
    );
  });

  it('applies custom view filters to the live frame and reloads it', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    renderViewPage();

    const initialFrame = await screen.findByTestId('view-frame');
    expect(screen.queryByTestId('view-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('vt-customviews'));
    fireEvent.click(screen.getByTestId('vt-cv-manage'));

    expect(screen.getByTestId('view-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('apply-filtered-custom-view'));

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute(
        'src',
        filteredOverviewSrc,
      ),
    );

    expect(openSpy).toHaveBeenCalledWith(
      '/?server=12&view=Overview&customView=6',
      '_blank',
    );
    expect(screen.getByTestId('view-frame')).not.toBe(initialFrame);
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent(
      'View: East only',
    );
    expect(screen.getByTestId('custom-view-state')).toHaveTextContent(
      JSON.stringify({ filters: regionFilters }),
    );
  });

  it('clears custom view filters when reverting', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderViewPage();

    fireEvent.click(await screen.findByTestId('vt-customviews'));
    fireEvent.click(await screen.findByTestId('vt-cv-manage'));
    fireEvent.click(screen.getByTestId('apply-filtered-custom-view'));

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute(
        'src',
        filteredOverviewSrc,
      ),
    );
    const filteredFrame = screen.getByTestId('view-frame');

    fireEvent.click(screen.getByTestId('vt-revert'));

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute(
        'src',
        '/server#/render/12/Overview?live=1&t=1',
      ),
    );

    expect(screen.getByTestId('view-frame')).not.toBe(filteredFrame);
    expect(screen.getByTestId('custom-view-state')).toHaveTextContent(
      '{"filters":[]}',
    );
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent(
      'View: Original',
    );
  });

  it('opens the Share dialog with the absolute encoded view link and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    api.getWorkbook.mockResolvedValue({
      ...detail,
      views: [{ name: 'Sales & profit', kind: 'sheet', position: 0 }],
    });

    renderViewPage('Sales & profit');

    fireEvent.click(await screen.findByTestId('vt-share'));

    const expectedUrl = `${window.location.origin}/server#/workbooks/12/v/Sales%20%26%20profit`;
    expect(await screen.findByTestId('share-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('share-link')).toHaveValue(expectedUrl);

    fireEvent.click(screen.getByTestId('share-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expectedUrl));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('falls back to a copy prompt when clipboard access fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue(null);

    renderViewPage();

    fireEvent.click(await screen.findByTestId('vt-share'));
    fireEvent.click(await screen.findByTestId('share-copy'));

    const expectedUrl = `${window.location.origin}/server#/workbooks/12/v/Overview`;
    await waitFor(() =>
      expect(promptSpy).toHaveBeenCalledWith('Copy this link', expectedUrl),
    );
    expect(writeText).toHaveBeenCalledWith(expectedUrl);
  });

  it('applies the default custom view of this user when the view opens', async () => {
    api.customViews.mockResolvedValue([
      { id: 8, workbookId: 12, ownerId: 3, name: 'Theirs', viewName: 'Overview', state: { filters: [] }, shared: true, isDefault: true, createdAt: '2026-01-01' },
      { id: 9, workbookId: 12, ownerId: 7, name: 'East only', viewName: 'Overview', state: { filters: regionFilters }, shared: false, isDefault: true, createdAt: '2026-01-01' },
    ]);
    renderViewPage();

    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute('src', filteredOverviewSrc),
    );
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent('View: East only');
  });

  it('lists custom views in the View menu: Original, each view, Save, Manage', async () => {
    api.customViews.mockResolvedValue([
      { id: 9, workbookId: 12, ownerId: 7, name: 'East only', viewName: 'Overview', state: { filters: regionFilters }, shared: false, createdAt: '2026-01-01' },
      { id: 10, workbookId: 12, ownerId: 7, name: 'Other sheet', viewName: 'Details', state: {}, shared: false, createdAt: '2026-01-01' },
    ]);
    renderViewPage();
    fireEvent.click(await screen.findByTestId('vt-customviews'));
    expect(await screen.findByTestId('vt-cv-9')).toHaveTextContent('East only');
    expect(screen.queryByTestId('vt-cv-10')).not.toBeInTheDocument();           // only views of the open view
    fireEvent.click(screen.getByTestId('vt-cv-9'));
    await waitFor(() =>
      expect(screen.getByTestId('view-frame')).toHaveAttribute('src', filteredOverviewSrc),
    );
    expect(screen.getByTestId('vt-customviews')).toHaveTextContent('View: East only');
    fireEvent.click(screen.getByTestId('vt-customviews'));
    fireEvent.click(screen.getByTestId('vt-cv-original'));
    await waitFor(() =>
      expect(screen.getByTestId('vt-customviews')).toHaveTextContent('View: Original'),
    );
    fireEvent.click(screen.getByTestId('vt-customviews'));
    fireEvent.click(screen.getByTestId('vt-cv-save'));
    expect(await screen.findByTestId('view-panel')).toBeInTheDocument();
  });

  it('shows an alert when the workbook is not found', async () => {
    api.getWorkbook.mockRejectedValueOnce(
      Object.assign(new Error('Missing'), { status: 404 }),
    );
    renderViewPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This workbook does not exist or you cannot see it',
    );
    expect(screen.queryByTestId('view-page')).not.toBeInTheDocument();
  });
});
