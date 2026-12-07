// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId } from 'react';
import './model.css';

export type VennJoinType = 'inner' | 'left' | 'right' | 'full';

export interface VennIconProps {
  type: VennJoinType;
  selected?: boolean;
  onClick?: () => void;
}

const JOIN_LABELS: Record<VennJoinType, string> = {
  inner: 'Inner join',
  left: 'Left join',
  right: 'Right join',
  full: 'Full join',
};

export function VennIcon({
  type,
  selected = false,
  onClick,
}: VennIconProps) {
  const reactId = useId();
  const clipId = `ds-m-venn-clip-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const label = JOIN_LABELS[type];
  const className = [
    'ds-m-venn',
    `ds-m-venn-${type}`,
    onClick ? 'ds-m-venn-button' : '',
    selected ? 'ds-m-venn-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const graphic = (
    <svg
      className="ds-m-venn-svg"
      viewBox="0 0 60 40"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="22" cy="20" r="16" />
        </clipPath>
      </defs>

      {(type === 'left' || type === 'full') && (
        <circle
          className="ds-m-venn-region"
          data-region="left"
          cx="22"
          cy="20"
          r="16"
          fill="currentColor"
        />
      )}
      {(type === 'right' || type === 'full') && (
        <circle
          className="ds-m-venn-region"
          data-region="right"
          cx="38"
          cy="20"
          r="16"
          fill="currentColor"
        />
      )}
      {type === 'inner' && (
        <circle
          className="ds-m-venn-region"
          data-region="lens"
          cx="38"
          cy="20"
          r="16"
          fill="currentColor"
          clipPath={`url(#${clipId})`}
        />
      )}

      <circle
        className="ds-m-venn-outline"
        cx="22"
        cy="20"
        r="16"
        fill="none"
        stroke="currentColor"
      />
      <circle
        className="ds-m-venn-outline"
        cx="38"
        cy="20"
        r="16"
        fill="none"
        stroke="currentColor"
      />
    </svg>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-pressed={selected}
        onClick={onClick}
      >
        {graphic}
      </button>
    );
  }

  return (
    <span className={className} role="img" aria-label={label}>
      {graphic}
    </span>
  );
}

export default VennIcon;
