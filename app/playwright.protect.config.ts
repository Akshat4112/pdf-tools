import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './protect-tests',
  workers: 1,
  timeout: 40_000,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: 'http://127.0.0.1:4189/pdf-tools/',
    screenshot: 'off', trace: 'off', video: 'off',
    launchOptions: { executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH, args: ['--no-sandbox'] },
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'vite preview --config vite.protect.config.ts --host 127.0.0.1 --port 4189 --strictPort',
    url: 'http://127.0.0.1:4189/pdf-tools/protect-tests/harness.html',
    reuseExistingServer: false,
  },
})
