// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
declare module 'd3-hierarchy' {
  export interface Circle {
    r: number;
    x?: number;
    y?: number;
  }
  /** Packs circles (given their radius) so none overlap; sets x and y on each. */
  export function packSiblings<T extends Circle>(circles: T[]): T[];
  /** The smallest circle enclosing the circles. */
  export function packEnclose(circles: Circle[]): { x: number; y: number; r: number } | null;
}
