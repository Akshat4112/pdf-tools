import { defineConfig, devices } from '@playwright/test'
import { SITE_BASE } from './src/lib/siteConfig'

// Opt-in, local-only qualification. No production paths, device or Safari claims.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/staticWebpCandidate.spec.ts',
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://127.0.0.1:4186${SITE_BASE}`, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH, args: ['--no-sandbox'] } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4186 --strictPort',
    url: `http://127.0.0.1:4186${SITE_BASE}`,
    reuseExistingServer: false,
  },
})
