import { defineConfig } from '@playwright/test'
import compatibility from './playwright.compat.config'

// Focused Chromium/Firefox/WebKit regressions plus independent R2 readback, not native
// Safari/Android certification. Form and overlay downloads are synthetic only.
export default defineConfig({
  ...compatibility,
  testMatch: ['**/fillForms.spec.ts', '**/overlays.spec.ts'],
  grep: /explicit flattened export|flattening a form with another annotation|flatten a supported form with existing markup|numbering selected pages|German watermark supports/,
  projects: compatibility.projects?.filter(({ name }) => (name === 'chromium-desktop-compat' || name === 'firefox-desktop-compat' || name === 'webkit-desktop-compat')),
})
