import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {openDocument} from '../../src/engines/pdfjs'
import {defaults,overlayDocuments,overlayErrorMessage,type Options} from './overlay'
import {overlayFixture} from './fixture'

type Prepared=Awaited<ReturnType<typeof overlayDocuments>>
function App(){
 const [options,setOptions]=useState<Options>(defaults)
 const [result,setResult]=useState<Prepared|null>(null),[page,setPage]=useState(1),[busy,setBusy]=useState(false),[error,setError]=useState(''),[rendered,setRendered]=useState<number[]>([])
 const [link,setLink]=useState<{result:Prepared;href:string}|null>(null),[status,setStatus]=useState('Ready to preview built-in synthetic pages.')
 const generation=useRef(0),job=useRef<AbortController|null>(null),canvas=useRef<HTMLCanvasElement>(null)
 function invalidate(){generation.current++;job.current?.abort();job.current=null;setBusy(false);setError('');setResult(null);setRendered([]);setPage(1)}
 function change(patch:Partial<Options>){invalidate();setOptions(prev=>({...prev,...patch}));setStatus('Settings changed. Prepare a new preview.')}
 function reset(){invalidate();setOptions(defaults);setStatus('Ready to preview built-in synthetic pages.')}
 function cancel(){invalidate();setStatus('Cancelled. No output prepared.')}
 useEffect(()=>{window.addEventListener('pagehide',reset);return()=>{window.removeEventListener('pagehide',reset);generation.current++;job.current?.abort()}},[])
 useEffect(()=>{
   if(!result){setLink(null);return}
   const url=URL.createObjectURL(new Blob([new Uint8Array(result.output.bytes)],{type:'application/pdf'}));setLink({result,href:url})
   return()=>URL.revokeObjectURL(url)
 },[result])
 useEffect(()=>{
   if(!result)return
   const controller=new AbortController(),element=canvas.current
   let cancel:(()=>void)|undefined
   void (async()=>{
      const doc=await openDocument(result.output.bytes,{strict:true,quiet:true,signal:controller.signal})
      try{
        const p=await doc.getPage(page)
        try{
          if(!element||controller.signal.aborted)return
          const initial=p.getViewport({scale:1}),viewport=p.getViewport({scale:Math.min(1,640/Math.max(initial.width,initial.height))})
          element.width=Math.ceil(viewport.width);element.height=Math.ceil(viewport.height)
          const context=element.getContext('2d')
          if(!context)throw new Error('Canvas unavailable')
          const render=p.render({canvas:element,canvasContext:context,viewport})
          cancel=render.cancel?.bind(render)
          await render.promise
          if(!controller.signal.aborted)setRendered(prev=>prev.includes(page)?prev:[...prev,page])
        }finally{p.cleanup()}
      }finally{await doc.destroy()}
   })().catch(()=>{if(!controller.signal.aborted)setError('Preview could not be rendered. Download remains unavailable until every page is reviewed.')})
   return()=>{controller.abort();cancel?.()}
 },[result,page])
 async function prepare(){
   invalidate();const epoch=generation.current,controller=new AbortController();job.current=controller;setBusy(true);setStatus('Preparing and checking geometry…')
   try{
     const output=await overlayDocuments(overlayFixture(false),overlayFixture(true),options,controller.signal)
     if(epoch===generation.current){setResult(output);setStatus('Review all output pages before downloading.')}
   }catch(e){if(epoch===generation.current&&!controller.signal.aborted){setError(overlayErrorMessage(e));setStatus('No output prepared. Adjust settings and retry.')}}
   finally{if(epoch===generation.current)setBusy(false)}
 }
 return <main>
   <h1>Aligned PDF overlay</h1>
   <p><strong>Local-only synthetic verification candidate, not published.</strong> Stack the supplied built-in ordinary synthetic fixture pages into a new PDF. No user file selection or arbitrary PDF parsing is available. This is neither an image watermark, a difference comparison, nor redaction. Source resources and hidden content may remain recoverable. Keep originals. Original colors only; color-channel recoloring is not supported. Output is a new artwork copy, not a document-preserving edit.</p>
   <p>Built-in pair: four pages of blue and red rectangles with nonzero crop origins and 0°, 90°, 180°, 270° rotations. Output follows each base visible crop box upright. Offsets apply to every pair; any overlay outside a base page is refused. Exact fixture SHA-256 digests are validated before either source is parsed.</p>
   <label>Alignment <select value={options.alignment} onChange={e=>change({alignment:e.target.value as Options['alignment']})}><option value="center">Fit centered</option><option value="top-left">Fit top left</option></select></label>
   <label>Opacity (5–100%) <input type="number" min="5" max="100" value={options.opacity*100} onChange={e=>change({opacity:e.target.valueAsNumber/100})}/></label>
   <label>Scale relative to fit (10–100%) <input type="number" min="10" max="100" value={options.scale*100} onChange={e=>change({scale:e.target.valueAsNumber/100})}/></label>
   <label>Horizontal offset (points right) <input type="number" value={options.dx} onChange={e=>change({dx:e.target.valueAsNumber})}/></label>
   <label>Vertical offset (points down) <input type="number" value={options.dy} onChange={e=>change({dy:e.target.valueAsNumber})}/></label>
   <button disabled={busy} onClick={()=>void prepare()}>Prepare exact output preview</button>
   {busy&&<button onClick={cancel}>Cancel</button>}
   <button onClick={reset}>Start over</button>
   <p role="status">{status}</p>
   {error&&<p role="alert">{error}</p>}
   {result&&<section><label>Preview page <select value={page} onChange={e=>setPage(Number(e.target.value))}>{result.plan.map((_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label>
     <p>Overlay position from bottom left: {result.plan[page-1].x.toFixed(2)}, {result.plan[page-1].y.toFixed(2)} pt. Size: {result.plan[page-1].w.toFixed(2)} × {result.plan[page-1].h.toFixed(2)} pt. Opacity {Math.round(options.opacity*100)}%.</p>
     <canvas key={page} ref={canvas} aria-label="Rendered output page preview"/>
     <p>{rendered.length}/{result.plan.length} pages previewed.</p>
     {rendered.length===result.plan.length&&link?.result===result&&result.output.verified&&<a href={link.href} download={result.output.name}>Download reviewed overlay PDF</a>}
   </section>}
 </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
