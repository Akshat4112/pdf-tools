import { defineConfig, devices } from '@playwright/test'
const port=4187
const baseURL=`http://127.0.0.1:${port}/pdf-tools/`
export default defineConfig({
  testDir:'./spikes/pdf-docx-candidate/e2e',workers:1,timeout:60_000,forbidOnly:Boolean(process.env.CI),
  use:{baseURL,trace:'off',screenshot:'off',video:'off'},
  projects:[
    {name:'desktop-chromium',use:{...devices['Desktop Chrome'],launchOptions:{executablePath:process.env.PDF_TOOLS_CHROMIUM_PATH}}},
    {name:'mobile-chromium',use:{...devices['Pixel 7'],launchOptions:{executablePath:process.env.PDF_TOOLS_CHROMIUM_PATH}}},
    {name:'desktop-firefox',use:{...devices['Desktop Firefox']}},
    {name:'desktop-webkit',use:{...devices['Desktop Safari']}},
  ],
  webServer:{command:`npx vite preview --config vite.pdf-docx-candidate.config.ts --host 127.0.0.1 --port ${port} --strictPort`,url:baseURL+'spikes/pdf-docx-candidate/index.html',reuseExistingServer:false},
})
