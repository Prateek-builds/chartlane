// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { MigrationDashboard } from './MigrationDashboard';

export function MigrateApp() {
  return (
    <main className="migrate-app">
      <header className="migrate-app-header">
        <h1>Server migration</h1>
      </header>
      <MigrationDashboard />
    </main>
  );
}
