// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export function Logo() {
  return (
    <svg
      className="chartlane-logo"
      data-testid="chartlane-logo"
      width="124"
      height="30"
      viewBox="0 0 124 30"
      role="img"
      aria-label="ChartLane"
    >
      <polygon
        points="15,1.5 26.5,8.25 26.5,21.75 15,28.5 3.5,21.75 3.5,8.25"
        fill="#2f6fed"
      />
      <path
        d="M19.5 11.2a6 6 0 1 0 0 7.6"
        fill="none"
        stroke="#ffffff"
        strokeWidth="3.4"
      />
      <text
        x="34"
        y="21"
        fill="#1b2430"
        fontFamily="system-ui, sans-serif"
        fontSize="17"
        fontWeight="750"
        letterSpacing="0.2"
      >
        ChartLane
      </text>
    </svg>
  );
}

export default Logo;
