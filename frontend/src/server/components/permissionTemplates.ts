// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { PermissionRule } from '../types';

/** Tableau-style permission templates: a preset of capabilities for one grantee (only those the item type offers are applied). */
export type PermissionTemplate = 'view' | 'explore' | 'publish' | 'administer' | 'denied';

export const TEMPLATE_LABELS: Record<PermissionTemplate, string> = {
  view: 'View',
  explore: 'Explore',
  publish: 'Publish',
  administer: 'Administer',
  denied: 'Denied',
};

const VIEW = ['Read', 'Connect', 'Filter', 'ViewComments', 'AddComment', 'ExportImage', 'ExportData', 'ShareView'];
const EXPLORE = [...VIEW, 'ViewUnderlyingData', 'WebAuthoring'];
const PUBLISH = [...EXPLORE, 'Write', 'ExportXml'];

export function applyTemplate(
  rule: PermissionRule,
  caps: string[],
  template: PermissionTemplate,
): PermissionRule {
  const capabilities: PermissionRule['capabilities'] = {};
  if (template === 'denied') {
    for (const cap of caps) {
      capabilities[cap] = 'deny';
    }
  } else if (template === 'administer') {
    for (const cap of caps) {
      capabilities[cap] = 'allow';
    }
  } else {
    const wanted = template === 'view' ? VIEW : template === 'explore' ? EXPLORE : PUBLISH;
    for (const cap of caps) {
      if (wanted.includes(cap)) {
        capabilities[cap] = 'allow';
      }
    }
  }
  return { ...rule, capabilities };
}
