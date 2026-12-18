import { defineConfig, devices } from '@playwright/test'
const port = 4184
const baseURL = `http://127.0.0.1:${port}/pdf-tools/`
export default defineConfig({
  testDir: './candidates/e2e',
  workers: 1,
  timeout: 45_000,
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL, trace: 'off', screenshot: 'off', video: 'off', launchOptions: { executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH } },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite preview --config vite.converter-candidates.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL + 'candidates/txt-to-pdf.html',
    reuseExistingServer: false,
  },
})
