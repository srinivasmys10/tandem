import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// macOS 27 blocks a Playwright-launched Firefox from reading the real Firefox
// app-data directory. Give the test browser its own home; this is a no-op on
// Linux, where CI runs.
const firefoxHome = join(tmpdir(), 'tandem-playwright-firefox-home');
if (process.platform === 'darwin') mkdirSync(firefoxHome, { recursive: true });

/**
 * Real-browser end-to-end checks. The app is served from the production build
 * so the service worker, hashed assets and module Worker behave exactly as in
 * deployment. Run with `npm run test:e2e` (builds first).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions:
          process.platform === 'darwin'
            ? { env: { ...process.env, CFFIXED_USER_HOME: firefoxHome } }
            : {},
      },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: 'TANDEM_E2E_STALL=1 npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
