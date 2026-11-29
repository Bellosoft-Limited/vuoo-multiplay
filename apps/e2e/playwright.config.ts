import { defineConfig, devices } from '@playwright/test';

import { E2E_ADMIN } from './tests/credentials.js';

const E2E_LOCALES = ['pt-BR', 'en-GB'] as const;

// E2E tests of the interface flows (docs/stack.md §12; docs/testing.md). Starts the in-memory server
// (apps/server/scripts/e2e-server.ts) and the Vite apps (web and display) on their own ports, so they do not clash with
// `pnpm dev`. `*.e2e.ts` files: the root Vitest does not run them.

const SERVER_PORT = 3100;
const WEB_PORT = 5273;
const DISPLAY_PORT = 5274;

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${String(WEB_PORT)}`,
    trace: 'retain-on-failure',
  },
  // Every flow runs once per locale: the browser language, the room language and the expected texts all follow
  // the project's `locale` (docs/localization.md §8).
  projects: E2E_LOCALES.map((locale) => ({
    name: locale,
    use: { ...devices['Desktop Chrome'], locale },
  })),
  webServer: [
    {
      command: 'pnpm --filter @vuoo/server exec node --import tsx scripts/e2e-server.ts',
      url: `http://127.0.0.1:${String(SERVER_PORT)}/api/health`,
      env: {
        E2E_SERVER_PORT: String(SERVER_PORT),
        E2E_WEB_ORIGIN: `http://localhost:${String(WEB_PORT)}`,
        E2E_DISPLAY_ORIGIN: `http://localhost:${String(DISPLAY_PORT)}`,
        E2E_ADMIN_EMAIL: E2E_ADMIN.email,
        E2E_ADMIN_PASSWORD: E2E_ADMIN.password,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @vuoo/web exec vite --port ${String(WEB_PORT)} --strictPort`,
      url: `http://localhost:${String(WEB_PORT)}`,
      env: {
        VUOO_API_URL: `http://127.0.0.1:${String(SERVER_PORT)}`,
        // "Open big screen" opens the Display of this stack (ADR-0004).
        VITE_DISPLAY_URL: `http://localhost:${String(DISPLAY_PORT)}`,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @vuoo/display exec vite --port ${String(DISPLAY_PORT)} --strictPort`,
      url: `http://localhost:${String(DISPLAY_PORT)}`,
      env: {
        VUOO_API_URL: `http://127.0.0.1:${String(SERVER_PORT)}`,
        // The web app that may hand a pairing code to this Display (ADR-0004).
        VITE_WEB_ORIGIN: `http://localhost:${String(WEB_PORT)}`,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
