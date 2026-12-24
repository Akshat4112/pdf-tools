import {defineConfig} from '@playwright/test'
import imagesConfig from './playwright.images.config'
// Dedicated synthetic-only gate; never part of production routes or the ordinary image-engine test match.
export default defineConfig({...imagesConfig,testMatch:'**/colorTransform.probe.ts',use:{...imagesConfig.use,baseURL:'http://127.0.0.1:4194/pdf-tools/'},webServer:{command:'npx vite --config vite.color-probe.config.ts --force --host 127.0.0.1 --port 4194 --strictPort',url:'http://127.0.0.1:4194/pdf-tools/e2e/images-engine/colorTransformHarness.html',reuseExistingServer:false}})
