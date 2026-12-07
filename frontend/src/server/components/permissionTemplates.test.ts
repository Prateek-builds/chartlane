// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { PermissionRule } from '../types';
import { applyTemplate } from './permissionTemplates';

const rule: PermissionRule = { granteeType: 'group', granteeId: 3, capabilities: { Delete: 'allow' } };
const workbookCaps = ['Read', 'Filter', 'ViewComments', 'AddComment', 'ExportImage', 'ExportData', 'ViewUnderlyingData', 'ShareView', 'WebAuthoring', 'Write', 'ExportXml', 'ChangeHierarchy', 'Delete', 'ChangePermissions'];

describe('permission templates', () => {
  it('View allows reading and interacting, nothing that edits', () => {
    const out = applyTemplate(rule, workbookCaps, 'view').capabilities;
    expect(out.Read).toBe('allow');
    expect(out.Filter).toBe('allow');
    expect(out.WebAuthoring).toBeUndefined();
    expect(out.Write).toBeUndefined();
    expect(out.Delete).toBeUndefined();            // replaces the earlier grants
  });

  it('Explore adds web editing; Publish adds saving and downloading the workbook', () => {
    const explore = applyTemplate(rule, workbookCaps, 'explore').capabilities;
    expect(explore.WebAuthoring).toBe('allow');
    expect(explore.Write).toBeUndefined();
    const publish = applyTemplate(rule, workbookCaps, 'publish').capabilities;
    expect(publish.Write).toBe('allow');
    expect(publish.ExportXml).toBe('allow');
    expect(publish.Delete).toBeUndefined();
    expect(publish.ChangePermissions).toBeUndefined();
  });

  it('Administer allows and Denied denies every capability of the item', () => {
    const all = applyTemplate(rule, workbookCaps, 'administer').capabilities;
    expect(Object.keys(all).sort()).toEqual([...workbookCaps].sort());
    expect(Object.values(all).every((mode) => mode === 'allow')).toBe(true);
    const denied = applyTemplate(rule, workbookCaps, 'denied').capabilities;
    expect(Object.values(denied).every((mode) => mode === 'deny')).toBe(true);
  });

  it('only applies capabilities the item type offers (data sources)', () => {
    const out = applyTemplate(rule, ['Read', 'Connect', 'Write', 'Delete'], 'view').capabilities;
    expect(out).toEqual({ Read: 'allow', Connect: 'allow' });
  });
});
