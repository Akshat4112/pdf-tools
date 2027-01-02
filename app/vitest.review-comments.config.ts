import { defineConfig } from 'vitest/config'
if (process.env.PDF_TOOLS_REVIEW_RESEARCH !== '1') throw new Error('Explicit local synthetic review research enablement required.')
export default defineConfig({ test: { environment: 'node', include: ['research/review-comments/evaluation.test.ts', 'research/review-comments/localSession.test.ts'] } })
