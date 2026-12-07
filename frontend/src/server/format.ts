// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/** Dates in the server UI follow the signed-in user's time zone (My Account); the browser's zone until it is known. */
let userTimeZone: string | undefined;

export function setUserTimeZone(zone: string | undefined): void {
  userTimeZone = zone;
}

export function formatDateTime(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  try {
    return date.toLocaleString(undefined, userTimeZone ? { timeZone: userTimeZone } : undefined);
  } catch {
    return date.toLocaleString();
  }
}

export function formatDateOnly(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  try {
    return date.toLocaleDateString(undefined, userTimeZone ? { timeZone: userTimeZone } : undefined);
  } catch {
    return date.toLocaleDateString();
  }
}
