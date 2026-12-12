import { defineConfig } from 'vite'
import { resolve } from 'node:path'

/** One-purpose build, outside dist/ and therefore never a GitHub Pages input. */
export default defineConfig({
  base: '/pdf-tools/',
  publicDir: false,
  build: {
    outDir: 'node_modules/.protect-test-dist',
    emptyOutDir: true,
    rolldownOptions: { input: resolve(import.meta.dirname, 'protect-tests/harness.html') },
  },
  preview: {
    headers: {
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'",
    },
  },
})
