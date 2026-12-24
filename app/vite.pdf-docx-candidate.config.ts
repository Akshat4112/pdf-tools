import react from '@vitejs/plugin-react'
import { copyFileSync, cpSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
const output='dist-pdf-docx-candidate'
export default defineConfig({base:'/pdf-tools/',publicDir:false,plugins:[react(),{
  name:'copy-local-pdf-reader-assets',closeBundle(){
    const destination=resolve(output,'assets');mkdirSync(destination,{recursive:true})
    copyFileSync(resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),resolve(destination,'pdf.worker.min.mjs'))
    for(const folder of ['standard_fonts','cmaps','wasm','iccs']) cpSync(resolve('node_modules/pdfjs-dist',folder),resolve(destination,folder),{recursive:true})
  },
}],build:{outDir:output,rollupOptions:{input:{candidate:resolve('spikes/pdf-docx-candidate/index.html')}}}})
