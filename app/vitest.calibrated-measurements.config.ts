import { defineConfig } from 'vitest/config'
if(process.env.PDF_TOOLS_MEASUREMENT_RESEARCH!=='1')throw new Error('Explicit fixed synthetic measurement research enablement required.')
export default defineConfig({test:{environment:'node',include:['research/calibrated-measurements/evaluation.test.ts']}})
