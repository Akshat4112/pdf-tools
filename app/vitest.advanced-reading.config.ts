import {defineConfig} from 'vitest/config'
if(process.env.PDF_TOOLS_READING_RESEARCH!=='1')throw Error('Explicit local reading research gate required.')
export default defineConfig({test:{include:['research/advanced-reading/readingProbe.test.ts']}})
