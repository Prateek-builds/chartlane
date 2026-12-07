// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import DataSourcePage from './DataSourcePage';
import type { WorkbookDatasource } from './types';

const parameters = [
  { name: 'Top N', value: 10 },
  { name: 'Region', value: 'East' },
];

function DevHarness() {
  const [completed, setCompleted] = useState<WorkbookDatasource | null>(null);

  return (
    <div className="ds-dev-harness">
      <DataSourcePage parameters={parameters} onDone={setCompleted} />
      <section className="ds-dev-output" aria-live="polite">
        <h2>onDone payload</h2>
        <pre>
          {completed
            ? JSON.stringify(completed, null, 2)
            : 'Complete a connection to inspect the object passed to onDone.'}
        </pre>
      </section>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('The datasource dev harness root element is missing.');
}

createRoot(root).render(<DevHarness />);
