import { defineConfig } from 'vitest/config'
if (process.env.PDF_TOOLS_FIXED_ZIP_RESEARCH !== '1') throw Error('Explicit fixed synthetic ZIP research required.')
export default defineConfig({test:{environment:'node',include:['research/zip-batch/fixture.test.ts']}})
