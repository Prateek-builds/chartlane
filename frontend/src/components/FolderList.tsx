// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';

function FolderGroup<E extends { field: { name: string }; label?: string }>({
  name,
  entries,
  render,
  onHeaderMenu,
}: {
  name: string;
  entries: E[];
  render: (entries: E[]) => React.ReactNode;
  onHeaderMenu?: (name: string, x: number, y: number) => void;
}): React.ReactElement {
  const [open, setOpen] = React.useState(true);

  return (
    <div className="dp-folder" data-testid={`dp-folder-${name}`}>
      <button
        type="button"
        className="dp-folder-header"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onContextMenu={(event) => {
          if (!onHeaderMenu) return;
          event.preventDefault();
          onHeaderMenu(name, event.clientX, event.clientY);
        }}
      >
        <span className="dp-folder-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>{' '}
        {name} ({entries.length})
      </button>
      {open ? (
        <div className="dp-folder-body" style={{ paddingLeft: 12 }}>
          {render(entries)}
        </div>
      ) : null}
    </div>
  );
}

export function FolderList<E extends { field: { name: string }; label?: string }>({
  entries,
  folderOf,
  render,
  onHeaderMenu,
}: {
  entries: E[];
  folderOf: (entry: E) => string | undefined;
  render: (entries: E[]) => React.ReactNode;
  onHeaderMenu?: (name: string, x: number, y: number) => void;
}): React.ReactElement {
  const topLevel: E[] = [];
  const folders = new Map<string, E[]>();

  for (const entry of entries) {
    const folder = folderOf(entry);
    if (folder) {
      const folderEntries = folders.get(folder);
      if (folderEntries) {
        folderEntries.push(entry);
      } else {
        folders.set(folder, [entry]);
      }
    } else {
      topLevel.push(entry);
    }
  }

  const sortedFolders = Array.from(folders.entries()).sort(([left], [right]) =>
    left.localeCompare(right),
  );

  return (
    <>
      {render(topLevel)}
      {sortedFolders.map(([name, folderEntries]) => (
        <FolderGroup
          key={name}
          name={name}
          entries={folderEntries}
          render={render}
          onHeaderMenu={onHeaderMenu}
        />
      ))}
    </>
  );
}
