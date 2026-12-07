// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../account';

const api = vi.hoisted(() => ({
  profile: vi.fn(),
  updateProfile: vi.fn(),
  publishWorkbook: vi.fn(),
  listDatasources: vi.fn(),
  changePassword: vi.fn(),
}));
const session = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('../serverApi', () => ({ serverApi: api }));
vi.mock('../session', () => ({ useSession: () => ({ refresh: session.refresh, me: null }) }));
vi.mock('./Toast', () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock('./Dialog', () => ({
  Dialog: ({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) => (
    <div role="dialog" aria-label={title}>
      {children}
      {footer}
    </div>
  ),
}));

import { AccountPage } from './AccountPage';
import { NewWorkbookDialog, newWorkbookContent } from './NewMenu';
import { TagEditorDialog, parseTags } from './TagEditorDialog';

const profile = (over: Partial<Profile> = {}): Profile => ({
  username: 'carol',
  displayName: 'Carol',
  email: 'carol@example.org',
  authSource: 'local',
  identityManaged: false,
  preferences: { timeZone: 'UTC', language: 'en', startPage: 'explore' },
  options: { startPages: ['explore', 'favorites', 'recents'], languages: ['en'] },
  ...over,
});

beforeEach(() => {
  api.profile.mockResolvedValue(profile());
  api.updateProfile.mockImplementation(async (patch) => profile({ displayName: patch.displayName ?? 'Carol', preferences: { timeZone: patch.timeZone ?? 'UTC', language: 'en', startPage: patch.startPage ?? 'explore' } }));
  api.listDatasources.mockResolvedValue({ items: [{ id: 4, name: 'Orders' }], total: 1 });
  api.publishWorkbook.mockResolvedValue({ id: 91 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TagEditorDialog', () => {
  it('parses, adds, removes and saves tags', async () => {
    expect(parseTags(' a , b,, a ')).toEqual(['a', 'b']);
    const save = vi.fn().mockResolvedValue(undefined);
    const onSaved = vi.fn();
    render(<TagEditorDialog tags={['old', 'keep']} save={save} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.click(screen.getByTestId('tag-remove-old'));
    fireEvent.change(screen.getByTestId('tags-input'), { target: { value: 'new, keep' } });
    fireEvent.click(screen.getByTestId('tags-save'));
    await waitFor(() => expect(save).toHaveBeenCalledWith(['keep', 'new']));
    expect(onSaved).toHaveBeenCalled();
  });

  it('shows a save error', async () => {
    render(<TagEditorDialog tags={[]} save={vi.fn().mockRejectedValue(new Error('invalid tags'))} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByTestId('tags-input'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('tags-save'));
    expect(await screen.findByTestId('tags-error')).toHaveTextContent('invalid tags');
  });
});

describe('AccountPage', () => {
  it('saves name, email, time zone and start page', async () => {
    render(<AccountPage />);
    await screen.findByTestId('account-page');
    fireEvent.change(screen.getByTestId('account-name'), { target: { value: 'Carol C.' } });
    fireEvent.change(screen.getByTestId('account-startpage'), { target: { value: 'favorites' } });
    fireEvent.change(screen.getByTestId('account-timezone'), { target: { value: 'UTC' } });
    fireEvent.click(screen.getByTestId('account-save'));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ displayName: 'Carol C.', email: 'carol@example.org', timeZone: 'UTC', language: 'en', startPage: 'favorites' }));
    expect(session.refresh).toHaveBeenCalled();
  });

  it('locks name and email for directory users and sends only the preferences', async () => {
    api.profile.mockResolvedValue(profile({ identityManaged: true, authSource: 'ldap' }));
    render(<AccountPage />);
    await screen.findByTestId('account-managed');
    expect(screen.getByTestId('account-name')).toBeDisabled();
    fireEvent.click(screen.getByTestId('account-save'));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ timeZone: 'UTC', language: 'en', startPage: 'explore' }));
  });
});

describe('AccountPage password', () => {
  it('checks length and confirmation, then changes the password', async () => {
    api.changePassword.mockResolvedValue({ ok: true });
    render(<AccountPage />);
    await screen.findByTestId('account-password-form');
    fireEvent.change(screen.getByTestId('account-pw-current'), { target: { value: 'old-password' } });
    fireEvent.change(screen.getByTestId('account-pw-new'), { target: { value: 'short' } });
    fireEvent.click(screen.getByTestId('account-pw-save'));
    expect(await screen.findByTestId('account-pw-error')).toHaveTextContent('at least 8');
    fireEvent.change(screen.getByTestId('account-pw-new'), { target: { value: 'long-enough-1' } });
    fireEvent.change(screen.getByTestId('account-pw-confirm'), { target: { value: 'different-1' } });
    fireEvent.click(screen.getByTestId('account-pw-save'));
    expect(await screen.findByTestId('account-pw-error')).toHaveTextContent('do not match');
    expect(api.changePassword).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('account-pw-confirm'), { target: { value: 'long-enough-1' } });
    fireEvent.click(screen.getByTestId('account-pw-save'));
    await waitFor(() => expect(api.changePassword).toHaveBeenCalledWith('old-password', 'long-enough-1'));
  });

  it('has no password form for directory users', async () => {
    api.profile.mockResolvedValue(profile({ identityManaged: true, authSource: 'ldap' }));
    render(<AccountPage />);
    await screen.findByTestId('account-managed');
    expect(screen.queryByTestId('account-password-form')).not.toBeInTheDocument();
  });
});

describe('New workbook', () => {
  it('builds a blank workbook with one sheet, optionally on a published data source', () => {
    const blank = newWorkbookContent('W', null) as { sheets: Record<string, { datasource: string }>; order: string[]; datasources: unknown[] };
    expect(blank.order).toEqual(['Sheet 1']);
    expect(blank.datasources).toEqual([]);
    const withSource = newWorkbookContent('W', { id: 4, name: 'Orders' } as never) as { sheets: Record<string, { datasource: string }>; datasources: Array<{ published: { id: number } }> };
    expect(withSource.datasources[0].published.id).toBe(4);
    expect(withSource.sheets['Sheet 1'].datasource).toBe('ds1');
  });

  it('publishes the workbook and reports a name clash', async () => {
    api.publishWorkbook.mockRejectedValueOnce(new Error('A workbook with that name already exists'));
    render(<NewWorkbookDialog projects={[{ id: 2, name: 'Sales' } as never]} defaultProjectId={2} onClose={vi.fn()} />);
    fireEvent.change(screen.getByTestId('new-workbook-name'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByTestId('new-workbook-create'));
    expect(await screen.findByTestId('new-workbook-error')).toHaveTextContent('already exists');
    expect(api.publishWorkbook).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mine', projectId: 2 }));
  });
});
