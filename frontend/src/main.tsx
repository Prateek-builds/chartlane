// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { createRoot } from 'react-dom/client';
import App from './App';
import './app.css';
import { installDesktop } from './desktop/install';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const root = createRoot(container);
installDesktop(); // ChartLane Desktop only (no-op in the browser)

if (window.location.pathname.startsWith('/server')) {
  void import('./server/ServerApp').then(({ ServerApp }) => {
    root.render(<ServerApp />);
  });
} else if (window.location.pathname.startsWith('/migrate')) {
  void import('./migrate/MigrateApp').then(({ MigrateApp }) => {
    root.render(<MigrateApp />);
  });
} else {
  root.render(<App />);
}
