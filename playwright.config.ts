import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

// Use a pre-installed Chromium when present (cloud sandboxes); otherwise Playwright's own download.
const executablePath = process.env.PW_CHROMIUM ?? (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: `${process.env.PW_SKIP_BUILD ? '' : 'npm run build >/dev/null && '}DC_AI_FAKE=1 DC_AI_HOURLY_CAP=200 DC_PORT=3100 DC_DB=data/e2e.db DC_WIPE_DB=1 DC_ADMIN_EMAIL=admin@example.org DC_ADMIN_PASSWORD=admin-pass-2026 npx tsx server/index.ts`,
    url: 'http://localhost:3100/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
