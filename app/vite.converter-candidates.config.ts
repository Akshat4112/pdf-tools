import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const output = 'dist-converter-candidates'
export default defineConfig({
  base: '/pdf-tools/',
  publicDir: false,
  plugins: [react(), {
    name: 'copy-local-verification-worker',
    closeBundle() {
      const dest = resolve(output, 'assets')
      mkdirSync(dest, { recursive: true })
      copyFileSync(resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'), resolve(dest, 'pdf.worker.min.mjs'))
    },
  }],
  build: {
    outDir: output,
    rollupOptions: { input: { txt: resolve('candidates/txt-to-pdf.html'), csv: resolve('candidates/csv-to-pdf.html') } },
  },
})
