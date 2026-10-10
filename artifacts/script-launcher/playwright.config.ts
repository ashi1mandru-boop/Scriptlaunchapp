import { execFileSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';

// Use the Nix-provided browser on Replit, or Playwright's installed browser
// elsewhere. An explicit override is useful for CI; no store paths are pinned.
let executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if (!executablePath) {
  try {
    executablePath = execFileSync('which', ['chromium'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // Playwright reports its standard browser-install instructions if missing.
  }
}

export default defineConfig({
  testDir: './tests/browser',
  outputDir: '../../generated-artifacts/approval-tests',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 2,
  timeout: 30_000,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    // Use the managed frontend through the same proxy as the app preview.
    baseURL: 'http://localhost:80',
    launchOptions: { executablePath },
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
