import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => ({
  plugins: [react(), tailwindcss()],
  publicDir: command === 'serve' && mode === 'mock' ? 'public' : false,
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  test: {
    pool: 'vmThreads',
    maxWorkers: 2,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
}));
