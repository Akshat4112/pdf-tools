import { defineConfig } from '@playwright/test'
import compatibility from './playwright.compat.config'

// This is a focused R2 output matrix, not the general compatibility smoke.
// Reuse the same built artifact, loopback origin and privacy-audit boundary.
export default defineConfig({
  ...compatibility,
  testMatch: ['**/cropPdf.spec.ts', '**/resizePages.spec.ts', '**/imageStamp.spec.ts', '**/splitPageGraph.spec.ts'],
  projects: compatibility.projects?.filter(({ name }) => (
    name === 'firefox-desktop-compat' || name === 'webkit-desktop-compat'
  )),
})
