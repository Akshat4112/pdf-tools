import {defineConfig,devices} from '@playwright/test'
export default defineConfig({
 testDir:'./prototypes/pdf-overlay',testMatch:'browser.spec.ts',workers:1,timeout:60_000,expect:{timeout:15_000},forbidOnly:Boolean(process.env.CI),
 use:{baseURL:'http://127.0.0.1:43195/',trace:'off',screenshot:'off',video:'off'},
 projects:[{name:'desktop-chromium',use:{...devices['Desktop Chrome']}},{name:'mobile-chromium',use:{...devices['Pixel 7']}}],
 webServer:{command:'npx vite --config vite.overlay.config.ts --host 127.0.0.1 --port 43195 --strictPort',url:'http://127.0.0.1:43195/prototypes/pdf-overlay/',reuseExistingServer:false}
})
