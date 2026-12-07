// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import { serverApi } from '../serverApi';
import { DATASOURCE_CAPS, WORKBOOK_CAPS } from '../types';
import type {
  ContentKind,
  ContentPermissions,
  PermissionRule,
  PermissionsInfo,
} from '../types';
import { GranteePicker } from './GranteePicker';
import { PermissionMatrix } from './PermissionMatrix';
import '../styles/permissions.css';

interface ProjectPermissionTabsProps {
  projectId: number;
  contentPermissions: string;
  onSaved: () => void;
}

interface DefaultPermissionsPanelProps {
  projectId: number;
  kind: ContentKind;
  onSaved: () => void;
  panelId: string;
  labelledBy: string;
}

const DEFAULT_PERMISSION_TABS: ReadonlyArray<{
  kind: ContentKind;
  label: string;
}> = [
  { kind: 'workbooks', label: 'Default workbook permissions' },
  { kind: 'datasources', label: 'Default data source permissions' },
];

function normalizeContentPermissions(value: string): ContentPermissions {
  switch (value) {
    case 'managed_by_owner':
    case 'locked_to_project':
    case 'locked_to_project_without_nested':
      return value;
    default:
      return 'managed_by_owner';
  }
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

function copyRules(rules: PermissionRule[]): PermissionRule[] {
  return rules.map((rule) => ({
    ...rule,
    capabilities: { ...rule.capabilities },
  }));
}

function rulesWithCapabilities(rules: PermissionRule[]): PermissionRule[] {
  return copyRules(
    rules.filter((rule) => Object.keys(rule.capabilities).length > 0),
  );
}

function DefaultPermissionsPanel({
  projectId,
  kind,
  onSaved,
  panelId,
  labelledBy,
}: DefaultPermissionsPanelProps) {
  const [info, setInfo] = useState<PermissionsInfo | null>(null);
  const [rules, setRules] = useState<PermissionRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      setInfo(null);
      setRules([]);
      setError(null);

      try {
        const result = await serverApi.getDefaultPermissions(projectId, kind);
        if (!active) {
          return;
        }
        setInfo(result);
        setRules(copyRules(result.rules));
      } catch (loadError) {
        if (active) {
          setError(
            errorMessage(loadError, 'Failed to load default permissions.'),
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [projectId, kind]);

  const handleRulesChange = (nextRules: PermissionRule[]) => {
    setRules(nextRules);
    setError(null);
  };

  const handleAddRule = (rule: PermissionRule) => {
    setError(null);
    setRules((currentRules) => {
      const alreadyExists = currentRules.some(
        (currentRule) =>
          currentRule.granteeType === rule.granteeType &&
          currentRule.granteeId === rule.granteeId,
      );

      if (alreadyExists) {
        return currentRules;
      }

      return [
        ...currentRules,
        { ...rule, capabilities: { ...rule.capabilities } },
      ];
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    try {
      await serverApi.putDefaultPermissions(
        projectId,
        kind,
        rulesWithCapabilities(rules),
      );
      onSaved();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Failed to save default permissions.'));
    } finally {
      setSaving(false);
    }
  };

  const caps = kind === 'workbooks' ? WORKBOOK_CAPS : DATASOURCE_CAPS;

  return (
    <div
      className="srv-default-permissions"
      id={panelId}
      role="tabpanel"
      aria-labelledby={labelledBy}
      aria-busy={loading}
    >
      {loading && (
        <p className="srv-permission-loading" role="status">
          Loading default permissions…
        </p>
      )}

      {error !== null && (
        <div
          className="srv-permission-error"
          data-testid="default-permissions-error"
          role="alert"
        >
          {error}
        </div>
      )}

      {info !== null && (
        <>
          {info.locked && (
            <div
              className="srv-permission-locked-banner"
              data-testid="perm-locked-banner"
              role="status"
            >
              Managed by the locked parent project
            </div>
          )}

          <PermissionMatrix
            caps={caps}
            rules={rules}
            readOnly={!info.editable}
            onChange={handleRulesChange}
          />

          {info.editable && (
            <>
              <div className="srv-permission-grantee-picker">
                <GranteePicker
                  existing={rules}
                  onAdd={(grantee) => {
                    handleAddRule({
                      ...grantee,
                      capabilities: {},
                    });
                  }}
                />
              </div>

              <div className="srv-permission-save-actions">
                <button
                  type="button"
                  className="srv-button srv-button-primary"
                  data-testid="perm-save"
                  disabled={saving}
                  onClick={() => {
                    void handleSave();
                  }}
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export function ProjectPermissionTabs({
  projectId,
  contentPermissions,
  onSaved,
}: ProjectPermissionTabsProps) {
  const instanceId = useId();
  const [mode, setMode] = useState<ContentPermissions>(() =>
    normalizeContentPermissions(contentPermissions),
  );
  const [activeKind, setActiveKind] = useState<ContentKind>('workbooks');
  const [contentSaving, setContentSaving] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);

  useEffect(() => {
    setMode(normalizeContentPermissions(contentPermissions));
    setContentError(null);
  }, [contentPermissions, projectId]);

  const handleContentSave = async () => {
    setContentSaving(true);
    setContentError(null);

    try {
      await serverApi.updateProject(projectId, {
        contentPermissions: mode,
      });
      onSaved();
    } catch (saveError) {
      setContentError(
        errorMessage(saveError, 'Failed to save content permissions.'),
      );
    } finally {
      setContentSaving(false);
    }
  };

  const selectId = `${instanceId}-content-permissions`;
  const activeTabId = `${instanceId}-tab-${activeKind}`;
  const activePanelId = `${instanceId}-panel-${activeKind}`;

  return (
    <div className="srv-project-permissions">
      <section
        className="srv-content-permissions"
        aria-labelledby={`${instanceId}-content-permissions-heading`}
      >
        <label
          id={`${instanceId}-content-permissions-heading`}
          className="srv-content-permissions-label"
          htmlFor={selectId}
        >
          Content permissions
        </label>

        <div className="srv-content-permissions-controls">
          <select
            id={selectId}
            className="srv-select srv-content-permissions-select"
            data-testid="content-permissions-select"
            value={mode}
            disabled={contentSaving}
            onChange={(event) => {
              setMode(normalizeContentPermissions(event.target.value));
              setContentError(null);
            }}
          >
            <option value="managed_by_owner">Managed by owner</option>
            <option value="locked_to_project">Locked to project</option>
            <option value="locked_to_project_without_nested">
              Locked to project (not nested)
            </option>
          </select>

          <button
            type="button"
            className="srv-button srv-button-primary"
            data-testid="content-permissions-save"
            disabled={contentSaving}
            onClick={() => {
              void handleContentSave();
            }}
          >
            {contentSaving ? 'Saving…' : 'Save'}
          </button>
        </div>

        {contentError !== null && (
          <div
            className="srv-permission-error"
            data-testid="content-permissions-error"
            role="alert"
          >
            {contentError}
          </div>
        )}
      </section>

      <div
        className="srv-permission-tabs"
        role="tablist"
        aria-label="Default permissions"
      >
        {DEFAULT_PERMISSION_TABS.map((tab) => {
          const selected = tab.kind === activeKind;

          return (
            <button
              key={tab.kind}
              id={`${instanceId}-tab-${tab.kind}`}
              type="button"
              role="tab"
              className={
                selected
                  ? 'srv-permission-tab srv-permission-tab--active'
                  : 'srv-permission-tab'
              }
              data-testid={`default-permissions-tab-${tab.kind}`}
              aria-selected={selected}
              aria-controls={`${instanceId}-panel-${tab.kind}`}
              onClick={() => setActiveKind(tab.kind)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <DefaultPermissionsPanel
        key={`${projectId}-${activeKind}`}
        projectId={projectId}
        kind={activeKind}
        onSaved={onSaved}
        panelId={activePanelId}
        labelledBy={activeTabId}
      />
    </div>
  );
}
