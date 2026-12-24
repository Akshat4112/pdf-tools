import { defineConfig } from 'vitest/config'
if (process.env.PDF_TOOLS_REPLACEMENT_RESEARCH !== '1') throw new Error('Explicit local synthetic page replacement research enablement required.')
export default defineConfig({ test: { environment: 'node', include: ['research/page-replacement/evaluation.test.ts'] } })
