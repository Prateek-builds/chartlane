// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string): string[];
}

declare module 'fs' {
  export function readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string): string[];
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
}

declare module 'path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
}

declare const __dirname: string;
