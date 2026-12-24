import {defineConfig} from '@playwright/test'
import config from './playwright.config'
// Actual production entry-point tests with independent Poppler/Pillow readback.
export default defineConfig({...config,testIgnore:[],testMatch:'**/colorTransformProduction.probe.ts',timeout:90_000})
