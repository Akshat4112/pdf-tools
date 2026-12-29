import { defineConfig } from 'vitest/config'
if(process.env.PDF_TOOLS_CONVERTER_LAYOUT_RESEARCH!=='1')throw new Error('Explicit synthetic research enablement required')
export default defineConfig({test:{environment:'node',include:['research/converter-layout/evaluation.test.ts']}})
