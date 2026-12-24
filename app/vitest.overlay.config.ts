import { defineConfig } from 'vitest/config'
export default defineConfig({test:{environment:'node',include:['prototypes/pdf-overlay/overlay.spec.ts']},cacheDir:'.overlay-test-cache'})
