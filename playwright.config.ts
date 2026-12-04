import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

// Use a pre-installed Chromium when present (cloud sandboxes); otherwise Playwright's own download.
// PW_PORT / PW_DB let several checkouts run the browser tests side by side (defaults: 3100, data/e2e.db).
const port = Number(process.env.PW_PORT) || 3100;
const dbFile = process.env.PW_DB || 'data/e2e.db';
const executablePath = process.env.PW_CHROMIUM ?? (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: `${process.env.PW_SKIP_BUILD ? '' : 'npm run build >/dev/null && '}DC_AI_FAKE=1 DC_AI_HOURLY_CAP=200 DC_PORT=${port} DC_DB=${dbFile} DC_WIPE_DB=1 DC_ADMIN_EMAIL=admin@example.org DC_ADMIN_PASSWORD=admin-pass-2026 npx tsx server/index.ts`,
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
