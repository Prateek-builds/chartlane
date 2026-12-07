// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render as renderRtl,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FolderList } from './FolderList';

type Entry = {
  field: { name: string };
  label?: string;
  folder: string | undefined;
};

function makeEntry(name: string, folder?: string): Entry {
  return {
    field: { name },
    label: name,
    folder,
  };
}

function renderEntries(entries: Entry[]): React.ReactNode {
  return (
    <div className="test-entry-list">
      {entries.map((entry) => (
        <div
          key={entry.field.name}
          data-testid={`entry-${entry.field.name}`}
        >
          {entry.label ?? entry.field.name}
        </div>
      ))}
    </div>
  );
}

afterEach(() => {
  cleanup();
});

describe('FolderList', () => {
  it('groups entries by folder, renders top-level entries first, and sorts folders', () => {
    const entries = [
      makeEntry('beta-1', 'Beta'),
      makeEntry('top'),
      makeEntry('alpha-1', 'Alpha'),
      makeEntry('beta-2', 'Beta'),
      makeEntry('empty-folder', ''),
      makeEntry('alpha-2', 'Alpha'),
    ];
    const renderSpy = vi.fn(renderEntries);

    renderRtl(
      <FolderList
        entries={entries}
        folderOf={(entry) => entry.folder}
        render={renderSpy}
      />,
    );

    expect(
      renderSpy.mock.calls.map(([group]) =>
        group.map((entry) => entry.field.name),
      ),
    ).toEqual([
      ['top', 'empty-folder'],
      ['alpha-1', 'alpha-2'],
      ['beta-1', 'beta-2'],
    ]);

    const alpha = screen.getByTestId('dp-folder-Alpha');
    const beta = screen.getByTestId('dp-folder-Beta');
    const alphaButton = within(alpha).getByRole('button');

    expect(alphaButton.textContent).toContain('▾');
    expect(alphaButton.textContent).toContain('Alpha (2)');
    expect(alphaButton.getAttribute('aria-expanded')).toBe('true');
    expect(within(alpha).getByTestId('entry-alpha-1')).not.toBeNull();
    expect(within(alpha).getByTestId('entry-alpha-2')).not.toBeNull();
    expect(within(alpha).queryByTestId('entry-beta-1')).toBeNull();
    expect(within(beta).getByTestId('entry-beta-1')).not.toBeNull();
    expect(within(beta).getByTestId('entry-beta-2')).not.toBeNull();

    const alphaBody = alpha.querySelector<HTMLElement>('.dp-folder-body');
    expect(alphaBody).not.toBeNull();
    expect(alphaBody?.style.paddingLeft).toBe('12px');
  });

  it('collapsing a folder hides its entries', () => {
    const entries = [makeEntry('city', 'Geo'), makeEntry('country', 'Geo')];

    renderRtl(
      <FolderList
        entries={entries}
        folderOf={(entry) => entry.folder}
        render={renderEntries}
      />,
    );

    const folder = screen.getByTestId('dp-folder-Geo');
    const button = within(folder).getByRole('button');

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(within(folder).getByTestId('entry-city')).not.toBeNull();

    fireEvent.click(button);

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.textContent).toContain('▸');
    expect(within(folder).queryByTestId('entry-city')).toBeNull();
    expect(within(folder).queryByTestId('entry-country')).toBeNull();
    expect(folder.querySelector('.dp-folder-body')).toBeNull();
  });

  it('uses only the top-level render call when there are no folders', () => {
    const entries = [makeEntry('one'), makeEntry('two', '')];
    const renderSpy = vi.fn(renderEntries);

    renderRtl(
      <FolderList
        entries={entries}
        folderOf={(entry) => entry.folder}
        render={renderSpy}
      />,
    );

    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(renderSpy.mock.calls[0][0]).toEqual(entries);
    expect(screen.getByTestId('entry-one')).not.toBeNull();
    expect(screen.getByTestId('entry-two')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('.dp-folder')).toBeNull();
  });
});

describe('FolderList header menu', () => {
  it('reports a right-click on a folder header with its name', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const onHeaderMenu = vi.fn();
    render(
      <FolderList
        entries={[{ field: { name: 'Region' } }, { field: { name: 'Segment' } }]}
        folderOf={() => 'Geo'}
        render={(entries) => <>{entries.map((e) => <span key={e.field.name}>{e.field.name}</span>)}</>}
        onHeaderMenu={onHeaderMenu}
      />,
    );
    fireEvent.contextMenu(screen.getByText(/Geo/));
    expect(onHeaderMenu).toHaveBeenCalledWith('Geo', expect.any(Number), expect.any(Number));
  });
});
