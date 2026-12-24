import { defineConfig } from 'vitest/config'
if (process.env.PDF_TOOLS_DRAWING_REVISION_RESEARCH !== '1') throw new Error('Explicit local synthetic drawing revision research enablement required.')
export default defineConfig({ test: { environment: 'node', include: ['research/drawing-revision/evaluation.test.ts'] } })
