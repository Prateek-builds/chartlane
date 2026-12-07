// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Check, Trash2, User, Users, X } from 'lucide-react';
import { CAP_LABELS } from '../types';
import type { PermissionMode, PermissionRule } from '../types';
import { applyTemplate, TEMPLATE_LABELS } from './permissionTemplates';
import type { PermissionTemplate } from './permissionTemplates';
import '../styles/permissions.css';

interface PermissionMatrixProps {
  caps: string[];
  rules: PermissionRule[];
  readOnly: boolean;
  onChange: (rules: PermissionRule[]) => void;
}

type CellState = PermissionMode | 'unspecified';

function nextPermissionMode(mode: PermissionMode | undefined): PermissionMode | undefined {
  if (mode === undefined) {
    return 'allow';
  }
  if (mode === 'allow') {
    return 'deny';
  }
  return undefined;
}

function granteeDisplayName(rule: PermissionRule): string {
  if (rule.granteeName !== undefined) {
    return rule.granteeName;
  }
  return `${rule.granteeType === 'user' ? 'User' : 'Group'} ${rule.granteeId}`;
}

export function PermissionMatrix({
  caps,
  rules,
  readOnly,
  onChange,
}: PermissionMatrixProps) {
  const cycleCapability = (rowIndex: number, cap: string) => {
    if (readOnly) {
      return;
    }

    const rule = rules[rowIndex];
    if (!rule) {
      return;
    }

    const capabilities = { ...rule.capabilities };
    const nextMode = nextPermissionMode(capabilities[cap]);
    if (nextMode === undefined) {
      delete capabilities[cap];
    } else {
      capabilities[cap] = nextMode;
    }

    onChange(
      rules.map((currentRule, index) =>
        index === rowIndex ? { ...currentRule, capabilities } : currentRule,
      ),
    );
  };

  const applyRowTemplate = (rowIndex: number, template: PermissionTemplate) => {
    const rule = rules[rowIndex];
    if (readOnly || !rule) {
      return;
    }
    onChange(
      rules.map((current, index) =>
        index === rowIndex ? applyTemplate(current, caps, template) : current,
      ),
    );
  };

  const removeRule = (rowIndex: number) => {
    if (!readOnly) {
      onChange(rules.filter((_, index) => index !== rowIndex));
    }
  };

  return (
    <div className="srv-permission-matrix">
      <table className="srv-permission-table" aria-label="Permission matrix">
        <thead>
          <tr>
            <th scope="col" className="srv-permission-grantee-heading">
              Grantee
            </th>
            {caps.map((cap) => (
              <th scope="col" className="srv-permission-capability-heading" key={cap}>
                {CAP_LABELS[cap] ?? cap}
              </th>
            ))}
            {!readOnly && (
              <th scope="col" className="srv-permission-actions-heading">
                <span className="srv-permission-visually-hidden">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rules.map((rule, rowIndex) => {
            const name = granteeDisplayName(rule);
            const granteeKey = `${rule.granteeType}-${rule.granteeId}`;

            return (
              <tr key={granteeKey} data-testid={`perm-row-${granteeKey}`}>
                <td className="srv-permission-grantee-cell">
                  <div className="srv-permission-grantee">
                    {rule.granteeType === 'group' ? (
                      <Users
                        className="srv-permission-grantee-icon"
                        size={16}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    ) : (
                      <User
                        className="srv-permission-grantee-icon"
                        size={16}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    )}
                    <span className="srv-permission-grantee-name" title={name}>
                      {name}
                    </span>
                  </div>
                  {!readOnly && (
                    <div className="srv-permission-template-row">
                      <select
                                className="srv-permission-template"
                                data-testid={`perm-template-${granteeKey}`}
                                aria-label={`Template for ${name}`}
                                value=""
                                onChange={(event) => {
                                  if (event.target.value) {
                                    applyRowTemplate(rowIndex, event.target.value as PermissionTemplate);
                                  }
                                }}
                              >
                                <option value="">Apply…</option>
                                {(Object.keys(TEMPLATE_LABELS) as PermissionTemplate[]).map((key) => (
                                  <option key={key} value={key}>
                                    {TEMPLATE_LABELS[key]}
                                  </option>
                                ))}
                              </select>
                    </div>
                  )}
                </td>

                {caps.map((cap) => {
                  const mode = rule.capabilities[cap];
                  const state: CellState = mode ?? 'unspecified';
                  const label = CAP_LABELS[cap] ?? cap;

                  return (
                    <td className="srv-permission-value" key={cap}>
                      <button
                        type="button"
                        className={`srv-permission-cell srv-permission-cell--${state}`}
                        data-testid={`perm-cell-${granteeKey}-${cap}`}
                        aria-label={`${label}: ${state}`}
                        title={`${label}: ${state}`}
                        disabled={readOnly}
                        onClick={() => cycleCapability(rowIndex, cap)}
                      >
                        {mode === 'allow' ? (
                          <Check size={17} strokeWidth={2.4} aria-hidden="true" />
                        ) : mode === 'deny' ? (
                          <X size={17} strokeWidth={2.4} aria-hidden="true" />
                        ) : null}
                      </button>
                    </td>
                  );
                })}

                {!readOnly && (
                  <td className="srv-permission-remove-cell">
                    <button
                      type="button"
                      className="srv-permission-remove"
                      data-testid={`perm-remove-${granteeKey}`}
                      aria-label={`Remove ${name}`}
                      title={`Remove ${name}`}
                      onClick={() => removeRule(rowIndex)}
                    >
                      <Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rules.length === 0 && (
        <p className="srv-permission-empty" data-testid="perm-empty">
          No permissions are set for this item yet. Add a user or group below.
        </p>
      )}
    </div>
  );
}
