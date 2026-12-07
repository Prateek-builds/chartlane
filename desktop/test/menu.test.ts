// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test } from 'node:test';
import assert = require('node:assert/strict');
import { buildMenuTemplate } from '../src/menu';

type Template = ReturnType<typeof buildMenuTemplate>;
type Item = Template[number];

function children(item: Item): Item[] {
  assert.ok(Array.isArray(item.submenu), `${item.label} must have a submenu`);
  return item.submenu as Item[];
}

function menu(template: Template, label: string): Item {
  const found = template.find((item) => item.label === label);
  assert.ok(found, `missing menu ${label}`);
  return found;
}

function entry(template: Template, menuLabel: string, itemLabel: string): Item {
  const found = children(menu(template, menuLabel)).find(
    (item) => item.label === itemLabel,
  );
  assert.ok(found, `missing ${menuLabel} > ${itemLabel}`);
  return found;
}

function activate(item: Item): void {
  assert.equal(typeof item.click, 'function', `${item.label} must be clickable`);
  (item.click as unknown as () => void)();
}

test('builds all menus and dispatches every command', () => {
  const sent: string[] = [];
  const template = buildMenuTemplate(
    (action) => {
      sent.push(action);
    },
    'linux',
    {
      recent: [
        { path: '/work/alpha.chartlane', name: 'Alpha' },
        { path: '/work/beta.chartlanex', name: 'Beta' },
      ],
      signedIn: true,
    },
  );

  assert.deepEqual(template.map((item) => item.label), [
    'File',
    'Edit',
    'Data',
    'Worksheet',
    'Dashboard',
    'Server',
    'Window',
    'Help',
  ]);

  const commands = [
    ['File', 'New', 'file:new'],
    ['File', 'Open...', 'file:open'],
    ['File', 'Open Tableau Workbook...', 'file:import-tableau'],
    ['File', 'Save', 'file:save'],
    ['File', 'Save As...', 'file:save-as'],
    ['File', 'Export Packaged (.chartlanex)', 'file:export-packaged'],
    ['File', 'Preferences...', 'app:preferences'],
    ['Data', 'New Data Source', 'data:new'],
    ['Data', 'Edit Data Source', 'data:edit'],
    ['Data', 'Extract Data...', 'data:extract'],
    ['Data', 'Refresh Extracts', 'data:refresh'],
    ['Data', 'Work Offline', 'data:offline'],
    ['Worksheet', 'New Worksheet', 'sheet:new'],
    ['Worksheet', 'Duplicate', 'sheet:duplicate'],
    ['Worksheet', 'Clear', 'sheet:clear'],
    ['Dashboard', 'New Dashboard', 'dash:new'],
    ['Dashboard', 'Format', 'dash:format'],
    ['Server', 'Sign Out', 'server:signout'],
    ['Server', 'Publish Workbook...', 'server:publish-workbook'],
    ['Server', 'Publish Data Source...', 'server:publish-datasource'],
    ['Server', 'Open from Server...', 'server:open'],
    ['Server', 'Browse Projects', 'server:browse'],
    ['Help', 'About ChartLane Desktop', 'help:about'],
  ] as const;

  for (const [menuLabel, itemLabel, action] of commands) {
    activate(entry(template, menuLabel, itemLabel));
    assert.equal(sent[sent.length - 1], action, itemLabel);
  }

  const recent = entry(template, 'File', 'Open Recent');
  assert.equal(recent.enabled, true);
  const recentItems = children(recent);
  assert.deepEqual(recentItems.map((item) => item.label), ['Alpha', 'Beta']);
  activate(recentItems[0]!);
  activate(recentItems[1]!);
  assert.deepEqual(sent.slice(-2), [
    'file:open-recent:/work/alpha.chartlane',
    'file:open-recent:/work/beta.chartlanex',
  ]);

  const offline = entry(template, 'Data', 'Work Offline');
  assert.equal(offline.type, 'checkbox');
  assert.equal(offline.checked, false);
  assert.deepEqual(children(menu(template, 'Edit')).map((item) => item.role), [
    'undo',
    'redo',
    undefined,
    'cut',
    'copy',
    'paste',
  ]);

  const dataItems = children(menu(template, 'Data'));
  const extractIndex = dataItems.findIndex(
    (item) => item.label === 'Extract Data...',
  );
  const refreshIndex = dataItems.findIndex(
    (item) => item.label === 'Refresh Extracts',
  );
  assert.ok(extractIndex >= 0, 'Extract Data... must be present');
  assert.equal(refreshIndex, extractIndex + 1);

  const fileItems = children(menu(template, 'File'));
  assert.equal(fileItems[fileItems.length - 2]?.label, 'Preferences...');
  assert.equal(entry(template, 'File', 'Exit').role, 'quit');
});

test('server availability follows sign-in state and empty recents are disabled', () => {
  const sessionItems = [
    'Sign Out',
    'Publish Workbook...',
    'Publish Data Source...',
    'Open from Server...',
    'Browse Projects',
  ];

  for (const signedIn of [false, true]) {
    const sent: string[] = [];
    const template = buildMenuTemplate(
      (action) => {
        sent.push(action);
      },
      'win32',
      { recent: [], signedIn },
    );

    assert.equal(entry(template, 'Server', 'Sign In...').enabled, !signedIn);
    for (const label of sessionItems) {
      assert.equal(entry(template, 'Server', label).enabled, signedIn, label);
    }

    const recent = entry(template, 'File', 'Open Recent');
    assert.equal(recent.enabled, false);
    assert.deepEqual(children(recent), []);

    if (!signedIn) {
      activate(entry(template, 'Server', 'Sign In...'));
      assert.deepEqual(sent, ['server:signin']);
    }
  }
});

test('macOS has a leading app menu and platform-specific quit labels', () => {
  const sent: string[] = [];
  const send = (action: string): void => {
    sent.push(action);
  };
  const mac = buildMenuTemplate(send, 'darwin', {
    recent: [],
    signedIn: false,
  });

  assert.equal(mac[0]?.label, 'ChartLane');
  activate(entry(mac, 'ChartLane', 'About ChartLane Desktop'));
  assert.deepEqual(sent, ['help:about']);

  const macPreferences = entry(mac, 'ChartLane', 'Preferences...');
  assert.equal(macPreferences.accelerator, 'CmdOrCtrl+,');
  activate(macPreferences);
  assert.deepEqual(sent, ['help:about', 'app:preferences']);

  activate(entry(mac, 'Help', 'About ChartLane Desktop'));
  assert.deepEqual(sent, [
    'help:about',
    'app:preferences',
    'help:about',
  ]);

  assert.equal(entry(mac, 'File', 'Quit').role, 'quit');
  assert.equal(entry(mac, 'ChartLane', 'Quit ChartLane').role, 'quit');
  assert.equal(
    children(menu(mac, 'File')).some(
      (item) => item.label === 'Preferences...',
    ),
    false,
  );

  const windows = buildMenuTemplate(send, 'win32', {
    recent: [],
    signedIn: false,
  });
  assert.equal(windows[0]?.label, 'File');
  assert.equal(entry(windows, 'File', 'Exit').role, 'quit');

  const windowsFileItems = children(menu(windows, 'File'));
  assert.equal(
    windowsFileItems[windowsFileItems.length - 2]?.label,
    'Preferences...',
  );
  activate(entry(windows, 'File', 'Preferences...'));
  assert.equal(sent[sent.length - 1], 'app:preferences');
});
