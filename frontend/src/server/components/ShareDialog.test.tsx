// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shareView = vi.fn();

vi.mock('../serverApi', () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return { ApiError, serverApi: { shareView: (...args: unknown[]) => shareView(...args) } };
});

import { ShareDialog, shareLink } from './ShareDialog';

function open(props: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onEmbed = vi.fn();
  render(
    <ShareDialog workbookId={7} workbookName="Sales" view="Sales by Region" canShare onClose={onClose} onEmbed={onEmbed} {...props} />,
  );
  return { onClose, onEmbed };
}

beforeEach(() => {
  shareView.mockReset();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

describe('ShareDialog', () => {
  it('shows the encoded link and copies it', async () => {
    open();
    const url = shareLink(7, 'Sales by Region');
    expect(url).toBe(`${window.location.origin}/server#/workbooks/7/v/Sales%20by%20Region`);
    expect(screen.getByTestId('share-link')).toHaveValue(url);
    fireEvent.click(screen.getByTestId('share-copy'));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(url));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('sends invitations to the recipients and reports each result', async () => {
    shareView.mockResolvedValue({ sent: 1, results: [{ recipient: 'erin', status: 'sent' }, { recipient: 'lee', status: 'no_access' }] });
    open();
    expect(screen.getByTestId('share-send')).toBeDisabled();
    fireEvent.change(screen.getByTestId('share-people'), { target: { value: 'erin, lee;  ' } });
    fireEvent.change(screen.getByTestId('share-message'), { target: { value: ' Look at this ' } });
    fireEvent.click(screen.getByTestId('share-send'));
    await waitFor(() => expect(shareView).toHaveBeenCalledWith(7, { view: 'Sales by Region', recipients: ['erin', 'lee'], message: 'Look at this' }));
    const results = await screen.findByTestId('share-results');
    expect(results).toHaveTextContent('erin: Invitation sent');
    expect(results).toHaveTextContent('lee: No permission to see this workbook');
    expect(screen.getByTestId('share-people')).toHaveValue('erin, lee;  ');     // kept: some were not sent
  });

  it('clears the fields when everyone was invited and shows API errors', async () => {
    shareView.mockResolvedValueOnce({ sent: 1, results: [{ recipient: 'erin', status: 'sent' }] });
    open();
    fireEvent.change(screen.getByTestId('share-people'), { target: { value: 'erin' } });
    fireEvent.click(screen.getByTestId('share-send'));
    await waitFor(() => expect(screen.getByTestId('share-people')).toHaveValue(''));
    shareView.mockRejectedValueOnce(new Error('not allowed'));
    fireEvent.change(screen.getByTestId('share-people'), { target: { value: 'vic' } });
    fireEvent.click(screen.getByTestId('share-send'));
    expect(await screen.findByTestId('share-error')).toHaveTextContent('not allowed');
  });

  it('disables the invite field without the ShareView right and links to the embed code', () => {
    const { onEmbed } = open({ canShare: false });
    expect(screen.getByTestId('share-people')).toBeDisabled();
    expect(screen.getByTestId('share-no-permission')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('share-embed'));
    expect(onEmbed).toHaveBeenCalled();
  });
});
