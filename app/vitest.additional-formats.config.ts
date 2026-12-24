import {defineConfig} from 'vitest/config'
if(process.env.PDF_TOOLS_ADDITIONAL_FORMATS_RESEARCH!=='1')throw new Error('Explicit fixed synthetic additional formats research enablement required.')
export default defineConfig({test:{environment:'node',include:['research/additional-formats/evaluation.test.ts']}})
