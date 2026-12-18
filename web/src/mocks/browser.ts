import { setupWorker } from 'msw/browser';
import { createDraftHandlers } from './handlers';
import { createMonitoringHandlers } from './monitoring';
import { createDemoHandlers } from './demo';

// No worker or fixture state is created at module import time. The Vite DEV
// branch is the only caller; production never starts or falls back to mocks.
export function startDraftMocks() {
  const worker = setupWorker(...createDraftHandlers(), ...createMonitoringHandlers(), ...createDemoHandlers());
  return worker.start({ onUnhandledFrame: 'bypass', serviceWorker: { url: '/mockServiceWorker.js' } });
}

// Discord view and /admin fixtures only; /demo and /admin/metrics reach the real runner and Prometheus.
export function startWorkspaceMocks() {
  const worker = setupWorker(...createDraftHandlers());
  return worker.start({ onUnhandledFrame: 'bypass', serviceWorker: { url: '/mockServiceWorker.js' } });
}
