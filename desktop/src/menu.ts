// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { MenuItemConstructorOptions } from 'electron';

export function buildMenuTemplate(
  send: (action: string) => void,
  platform: string,
  opts: { recent: { path: string; name: string }[]; signedIn: boolean },
): MenuItemConstructorOptions[] {
  const isMac = platform === 'darwin';
  const command = (
    label: string,
    action: string,
    enabled = true,
  ): MenuItemConstructorOptions => ({
    label,
    enabled,
    click: () => send(action),
  });

  const preferences: MenuItemConstructorOptions = {
    label: 'Preferences...',
    accelerator: 'CmdOrCtrl+,',
    click: () => send('app:preferences'),
  };

  const windowItems: MenuItemConstructorOptions[] = isMac
    ? [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ]
    : [{ role: 'minimize' }, { role: 'close' }];

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        command('New', 'file:new'),
        command('Open...', 'file:open'),
        {
          label: 'Open Recent',
          enabled: opts.recent.length > 0,
          submenu: opts.recent.map((recent) =>
            command(recent.name, `file:open-recent:${recent.path}`),
          ),
        },
        command('Open Tableau Workbook...', 'file:import-tableau'),
        { type: 'separator' },
        command('Save', 'file:save'),
        command('Save As...', 'file:save-as'),
        command('Export Packaged (.chartlanex)', 'file:export-packaged'),
        { type: 'separator' },
        ...(!isMac ? [preferences] : []),
        { label: isMac ? 'Quit' : 'Exit', role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
      ],
    },
    {
      label: 'Data',
      submenu: [
        command('New Data Source', 'data:new'),
        command('Edit Data Source', 'data:edit'),
        command('Extract Data...', 'data:extract'),
        command('Refresh Extracts', 'data:refresh'),
        { type: 'separator' },
        {
          label: 'Work Offline',
          type: 'checkbox',
          checked: false,
          click: () => send('data:offline'),
        },
      ],
    },
    {
      label: 'Worksheet',
      submenu: [
        command('New Worksheet', 'sheet:new'),
        command('Duplicate', 'sheet:duplicate'),
        command('Clear', 'sheet:clear'),
      ],
    },
    {
      label: 'Dashboard',
      submenu: [
        command('New Dashboard', 'dash:new'),
        command('Format', 'dash:format'),
      ],
    },
    {
      label: 'Server',
      submenu: [
        command('Sign In...', 'server:signin', !opts.signedIn),
        command('Sign Out', 'server:signout', opts.signedIn),
        { type: 'separator' },
        command('Publish Workbook...', 'server:publish-workbook', opts.signedIn),
        command('Publish Data Source...', 'server:publish-datasource', opts.signedIn),
        command('Open from Server...', 'server:open', opts.signedIn),
        command('Browse Projects', 'server:browse', opts.signedIn),
      ],
    },
    { label: 'Window', submenu: windowItems },
    {
      label: 'Help',
      submenu: [command('About ChartLane Desktop', 'help:about')],
    },
  ];

  if (isMac) {
    template.unshift({
      label: 'ChartLane',
      submenu: [
        command('About ChartLane Desktop', 'help:about'),
        { type: 'separator' },
        preferences,
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: 'Quit ChartLane', role: 'quit' },
      ],
    });
  }

  return template;
}
