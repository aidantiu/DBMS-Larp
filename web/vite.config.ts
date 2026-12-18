import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { monitoringProxy } from './server/monitoringProxy.ts';
import { demoRunner } from './server/demoRunner.ts';

export default defineConfig(({ command, mode }) => {
  // loadtest/.env holds the runner key and Grafana token; web/.env* overrides it.
  const serverEnv = { ...loadEnv(mode, '../loadtest', ''), ...loadEnv(mode, process.cwd(), '') };
  return {
  // Server-side only: PROMETHEUS_URL / GRAFANA_URL / GRAFANA_TOKEN / K6_RUNNER_HMAC_KEY never reach
  // the bundle (no VITE_ prefix). The demo runner also reads loadtest/.env, where the runner key lives.
  plugins: [
    react(), tailwindcss(),
    monitoringProxy(serverEnv),
    demoRunner(serverEnv),
  ],
  // public/ only holds the MSW worker: served for dev:mock and for `npm run dev`'s workspace fixtures.
  publicDir: command === 'serve' && (mode === 'mock' || process.env.VITE_WORKSPACE_MOCKS === 'true') ? 'public' : false,
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  test: {
    pool: 'vmThreads',
    maxWorkers: 2,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts'],
    restoreMocks: true,
  },
  };
});
