import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const e2eStallPlugin = {
  name: 'tandem-e2e-stall-navigation',
  configurePreviewServer(server: { middlewares: { use: (path: string, handler: (req: unknown, res: unknown) => void) => void } }) {
    if (process.env.TANDEM_E2E_STALL !== '1') return;
    // E2E-only endpoint that accepts a navigation and never answers, so the
    // production service worker must hit its navigation timeout.
    server.middlewares.use('/stalled-navigation', () => undefined);
  },
};

export default defineConfig({
  plugins: [react(), e2eStallPlugin],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  server: {
    host: 'localhost',
    port: 5173,
  },
  test: {
    // Playwright owns e2e/; Vitest only runs the unit and source-level suites.
    exclude: ['e2e/**', 'engineering-assessment/**', 'node_modules/**', 'dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/vite-env.d.ts'],
      thresholds: {
        // Raised after adding focused hook/view tests; keep these gates honest
        // so new untested surface cannot hide behind already-covered logic.
        lines: 70,
        statements: 67,
        functions: 63,
        branches: 54,
        'src/music/import/**': {
          lines: 88,
          statements: 85,
          functions: 85,
          branches: 74,
        },
        'src/state/**': {
          lines: 85,
          statements: 80,
          functions: 85,
          branches: 70,
        },
      },
    },
  },
});
