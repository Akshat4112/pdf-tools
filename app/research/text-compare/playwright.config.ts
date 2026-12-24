import { fileURLToPath } from 'node:url'
import { defineConfig,devices } from '@playwright/test'
if(process.env.PDF_TOOLS_TEXT_RESEARCH!=='1')throw Error('Explicit local research gate required.')
export default defineConfig({testDir:'.',testMatch:'harness.spec.ts',workers:1,timeout:30_000,
  use:{baseURL:'http://127.0.0.1:4193',trace:'off',screenshot:'off',video:'off',
    launchOptions:{executablePath:process.env.PDF_TOOLS_CHROMIUM_PATH,args:['--no-sandbox']}},
  projects:[{name:'desktop-chromium',use:{...devices['Desktop Chrome']}},{name:'mobile-chromium',use:{...devices['Pixel 7']}}],
  webServer:{cwd:fileURLToPath(new URL('../..',import.meta.url)),command:'npx vite preview --config research/text-compare/vite.config.ts',url:'http://127.0.0.1:4193/research/text-compare/',reuseExistingServer:false}})
