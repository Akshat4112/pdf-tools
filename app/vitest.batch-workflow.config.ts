import {defineConfig} from 'vitest/config'
if(process.env.PDF_TOOLS_BATCH_RESEARCH!=='1')throw new Error('Explicit local batch research enablement required.')
export default defineConfig({test:{include:['research/batch-workflow/recipe.test.ts']}})
