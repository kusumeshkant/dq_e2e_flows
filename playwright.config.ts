/**
 * L2 web flows. Projects:
 *   smoke  tests tagged @smoke (PR CI job "e2e-web-smoke", local stack)
 *   full   every *.spec.ts (nightly UAT)
 * Global setup runs env/guard.ts; teardown cleans the run's tagged data and
 * fails if any is left. Reports go to reports/ (artifacts only, never committed).
 */
import { defineConfig, devices } from '@playwright/test';

const onUat = process.env.TARGET === 'uat';
const webBaseUrl =process.env.E2E_WEB_BASE_URL ?? 'http://localhost:8080';

export default defineConfig({
  testDir: '.',
  testMatch: ['flows/**/*.spec.ts', 'security/**/*.spec.ts'],
  globalSetup: './lib/pwGlobalSetup.ts',
  globalTeardown: './lib/pwGlobalTeardown.ts',
  timeout: 120_000,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  outputDir: 'reports/playwright-artifacts',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'reports/playwright-html', open: 'never' }],
    ['junit', { outputFile: 'reports/junit/web.xml' }],
  ],
  use: {
    baseURL: webBaseUrl,
    // On UAT no traces or screenshots: they can hold tokens and personal data, and
    // artifacts of a public repo are downloadable by any signed-in GitHub user.
    trace: onUat ? 'off' : 'retain-on-failure',
    screenshot: onUat ? 'off' : 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/serve-static.mjs fixtures/web 8080',
    url: `${webBaseUrl}/store.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [
    { name: 'smoke', grep: /@smoke/, use: { ...devices['Desktop Chrome'] } },
    { name: 'full', use: { ...devices['Desktop Chrome'] } },
  ],
});
