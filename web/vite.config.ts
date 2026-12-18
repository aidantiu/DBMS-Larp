import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { monitoringProxy } from './server/monitoringProxy.ts';

export default defineConfig(({ command, mode }) => ({
  // Server-side only: PROMETHEUS_URL / GRAFANA_URL / GRAFANA_TOKEN never reach the bundle (no VITE_ prefix).
  plugins: [react(), tailwindcss(), monitoringProxy(loadEnv(mode, process.cwd(), ''))],
  publicDir: command === 'serve' && mode === 'mock' ? 'public' : false,
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  test: {
    pool: 'vmThreads',
    maxWorkers: 2,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts'],
    restoreMocks: true,
  },
}));
