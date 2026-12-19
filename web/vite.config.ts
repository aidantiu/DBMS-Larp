import { readFileSync } from 'node:fs';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { monitoringProxy } from './server/monitoringProxy.ts';
import { demoRunner } from './server/demoRunner.ts';

// Outside mock mode, the workspace routes go to the operator gateway (gateway/, started by `npm run dev`).
// It accepts only its own Host and Origin, so both are rewritten to the gateway's; the browser's
// Sec-Fetch-Site passes through unchanged, so cross-site requests are still refused.
function gatewayProxy(target = 'http://127.0.0.1:3000') {
  const route = { target, changeOrigin: true, headers: { origin: target } };
  return { '/session': route, '/api/': route, '/runner/': route };
}

// "Watch load test" opens where k6 sends most traffic: the first server and its hot channel (zipf), as one of
// its players. Only these three IDs reach the bundle, read from the same file k6 uses.
function loadTestWatch() {
  const data = JSON.parse(readFileSync(new URL('../loadtest/k6/data/full-seed.json', import.meta.url), 'utf8')) as
    { servers: { id: string; users: string[]; hot_channel: string }[] };
  const server = data.servers[0];
  return { userId: server.users[0], path: `/app/servers/${server.id}/channels/${server.hot_channel}` };
}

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
  // public/ only holds the MSW worker, served for dev:mock.
  publicDir: command === 'serve' && mode === 'mock' ? 'public' : false,
  define: { __LOAD_TEST_WATCH__: JSON.stringify(loadTestWatch()) },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: mode === 'mock' ? undefined : gatewayProxy(serverEnv.GATEWAY_URL) },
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
