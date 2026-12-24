import {defineConfig} from 'vitest/config'
// Explicit synthetic-only gate; never runs from the ordinary src test match.
if(process.env.PDF_TOOLS_STRUCTURED_RESEARCH!=='1')throw new Error('Enable the local synthetic research gate explicitly.')
export default defineConfig({test:{environment:'node',include:['research/structured-conversions/*.test.ts']}})
