import { defineConfig } from 'vite'
import { resolve,isAbsolute,relative,sep } from 'node:path'
import { cpSync,mkdirSync } from 'node:fs'
const requested=process.env.PDF_TEXT_RESEARCH_OUT_DIR
if(process.env.PDF_TOOLS_TEXT_RESEARCH!=='1'||!requested||!isAbsolute(requested))throw Error('Explicit local text research gate and dedicated absolute output directory required.')
const out=resolve(requested)
if(!relative(resolve('..'),out).startsWith('..'+sep))throw Error('Research output must not target public app build or source.')
export default defineConfig({base:'/',build:{outDir:out,emptyOutDir:false,
  rollupOptions:{input:resolve('research/text-compare/index.html')}},
  plugins:[{name:'research-pdfjs-local-assets',closeBundle(){
    const assets=resolve(out,'assets'),source=resolve('node_modules/pdfjs-dist')
    mkdirSync(assets,{recursive:true})
    cpSync(resolve(source,'legacy/build/pdf.worker.min.mjs'),resolve(assets,'pdf.worker.min.mjs'))
    cpSync(resolve(source,'LICENSE'),resolve(assets,'LICENSE_PDFJS'))
    for(const dir of ['standard_fonts','cmaps','wasm','iccs'])cpSync(resolve(source,dir),resolve(assets,dir),{recursive:true})
  }}],
  preview:{host:'127.0.0.1',port:4193,strictPort:true}})
