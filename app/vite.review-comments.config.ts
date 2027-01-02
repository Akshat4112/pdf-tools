import { defineConfig } from 'vite'
if(process.env.PDF_TOOLS_REVIEW_RESEARCH!=='1')throw new Error('Explicit local synthetic review research enablement required.')
export default defineConfig({server:{host:'127.0.0.1',hmr:false},publicDir:false,cacheDir:'.review-comments-dev-cache',build:{rollupOptions:{input:'research/review-comments/index.html'},outDir:'dist-review-comments'}})
