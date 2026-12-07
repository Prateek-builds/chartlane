// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { serverApi } from '../serverApi';
import {
  DATASOURCE_CAPS,
  PROJECT_CAPS,
  WORKBOOK_CAPS,
} from '../types';
import type { PermissionRule, PermissionsInfo } from '../types';
import { Dialog } from './Dialog';
import { EffectivePanel } from './EffectivePanel';
import { GranteePicker } from './GranteePicker';
import { PermissionMatrix } from './PermissionMatrix';
import { ProjectPermissionTabs } from './ProjectPermissionTabs';
import '../styles/permdialog.css';

export interface PermissionsDialogProps {
  kind: 'projects' | 'workbooks' | 'datasources';
  itemId: number;
  itemName: string;
  contentPermissions?: string;
  onClose: () => void;
  onSaved?: () => void;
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

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

export function PermissionsDialog({
  kind,
  itemId,
  itemName,
  contentPermissions,
  onClose,
  onSaved,
}: PermissionsDialogProps) {
  const [info, setInfo] = useState<PermissionsInfo | null>(null);
  const [rules, setRules] = useState<PermissionRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    setLoading(true);
    setSaving(false);
    setInfo(null);
    setRules([]);
    setError(null);

    const loadPermissions = async (): Promise<void> => {
      try {
        const result = await serverApi.getPermissions(kind, itemId);
        if (!active) {
          return;
        }

        setInfo(result);
        setRules(copyRules(result.rules));
      } catch (cause: unknown) {
        if (active) {
          setError(errorMessage(cause, 'Failed to load permissions.'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void loadPermissions();

    return () => {
      active = false;
    };
  }, [kind, itemId]);

  const caps =
    kind === 'projects'
      ? PROJECT_CAPS
      : kind === 'workbooks'
        ? WORKBOOK_CAPS
        : DATASOURCE_CAPS;

  const readOnly =
    info === null || info.locked || !info.editable;
  const canEdit = info !== null && !readOnly;

  const handleSave = async (): Promise<void> => {
    if (!canEdit || saving) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      await serverApi.putPermissions(
        kind,
        itemId,
        rulesWithCapabilities(rules),
      );
      onSaved?.();
      onClose();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Failed to save permissions.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={`Permissions: ${itemName}`}
      onClose={onClose}
      wide
    >
      <div
        className="srv-permissions-dialog"
        data-testid="permissions-dialog"
        aria-busy={loading || saving}
      >
        {loading && (
          <p className="srv-permissions-dialog-loading" role="status">
            Loading permissions…
          </p>
        )}

        {error !== null && (
          <div
            className="srv-permissions-dialog-error"
            data-testid="perm-error"
            role="alert"
          >
            {error}
          </div>
        )}

        {!loading && info !== null && (
          <>
            <section
              className="srv-permissions-dialog-main"
              aria-label="Permission rules"
            >
              {info.locked && (
                <div
                  className="srv-permissions-dialog-locked-banner"
                  data-testid="perm-locked-banner"
                  role="status"
                >
                  Permissions are managed by project{' '}
                  {info.source?.id ?? 'unknown'}
                </div>
              )}

              <div className="srv-permissions-dialog-matrix">
                <PermissionMatrix
                  caps={caps}
                  rules={rules}
                  readOnly={readOnly}
                  onChange={(nextRules) => {
                    setRules(nextRules);
                    setError(null);
                  }}
                />
              </div>

              {canEdit && (
                <>
                  <div className="srv-permissions-dialog-picker">
                    <GranteePicker
                      existing={rules}
                      onAdd={(grantee) => {
                        setRules((currentRules) => [
                          ...currentRules,
                          {
                            granteeType: grantee.granteeType,
                            granteeId: grantee.granteeId,
                            granteeName: grantee.granteeName,
                            capabilities: {},
                          },
                        ]);
                        setError(null);
                      }}
                    />
                  </div>

                  <div className="srv-permissions-dialog-actions">
                    <button
                      type="button"
                      className="srv-button srv-button-primary srv-permissions-dialog-save"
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
            </section>

            <div className="srv-permissions-dialog-effective">
              <EffectivePanel kind={kind} itemId={itemId} />
            </div>

            {kind === 'projects' && (
              <div className="srv-permissions-dialog-project">
                <ProjectPermissionTabs
                  projectId={itemId}
                  contentPermissions={
                    contentPermissions ?? 'managed_by_owner'
                  }
                  onSaved={() => {
                    onSaved?.();
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
