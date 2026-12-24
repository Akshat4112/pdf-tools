import {useEffect,useRef,useState,type ChangeEvent} from 'react'
import {openDocument} from '../../src/engines/pdfjs'
import {inspectPosterSource,startPoster,type PosterResult} from '../../src/tools/posterTileFlow'
import {planPoster,posterDefaults,POSTER_LIMITS,type PosterGeometry,type PosterOptions,type PosterPlan} from '../../src/tools/posterTilePlan'
import {FileSession} from '../../src/session/fileSession'
import {sanitizeFileName} from '../../src/security/fileNames'
type FileInput={displayName:string;bytes:Uint8Array}
const f=(n:number)=>Math.round(n*100)/100
function SourceCanvas({bytes,page,geometry,plan}:{bytes:Uint8Array;page:number;geometry:PosterGeometry;plan:PosterPlan}){
  const canvas=useRef<HTMLCanvasElement>(null),[status,setStatus]=useState('Rendering local page thumbnail…')
  useEffect(()=>{
    const controller=new AbortController(),element=canvas.current;let rendered=false
    void (async()=>{const doc=await openDocument(bytes,{strict:true,quiet:true,signal:controller.signal})
      try{const source=await doc.getPage(page);try{
        const viewport=source.getViewport({scale:Math.min(1,640/Math.max(geometry.width,geometry.height))})
        if(!element||controller.signal.aborted)return
        element.width=Math.ceil(viewport.width);element.height=Math.ceil(viewport.height)
        const context=element.getContext('2d',{willReadFrequently:true})
        if(!context)throw new Error('Canvas unavailable')
        await source.render({canvas:element,canvasContext:context,viewport}).promise;rendered=true
        if(!controller.signal.aborted)setStatus('Source thumbnail ready; tile boundaries share the export plan.')
      }finally{source.cleanup()}}finally{await doc.destroy()}
    })().catch(()=>{if(!controller.signal.aborted)setStatus('Source thumbnail unavailable. Schematic boundaries only.')})
    return()=>{controller.abort();if(!rendered&&element){element.width=1;element.height=1}}
  },[bytes,page,geometry])
  return <><div className="figure" style={{aspectRatio:geometry.width+'/'+geometry.height}}><canvas ref={canvas} aria-label="Source page thumbnail"/><svg viewBox={`0 0 ${plan.width} ${plan.height}`} role="img" aria-label="Poster tile boundaries in row-major order">
    {plan.tiles.map(tile=><g key={tile.index}><rect data-testid="poster-tile" data-index={tile.index} data-x={tile.x} data-y={tile.y} data-width={tile.width} data-height={tile.height} x={tile.x} y={tile.y} width={tile.width} height={tile.height} fill={tile.index%2?'#aac6ff44':'#e6c6ff44'} stroke="#163d92" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/><text x={tile.x+Math.min(tile.width/2,36)} y={tile.y+Math.min(tile.height/2,32)} fontSize={Math.max(12,Math.min(28,tile.width/4,tile.height/4))} fill="#143d92">#{tile.index}</text></g>)}
    </svg></div><p role="status">{status}</p></>
}
export default function Prototype(){
  const [file,setFile]=useState<FileInput|null>(null),[pages,setPages]=useState<PosterGeometry[]>([]),[page,setPage]=useState(1),[options,setOptions]=useState(posterDefaults),[tile,setTile]=useState(0),[result,setResult]=useState<PosterResult|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('Choose a static PDF.'),[error,setError]=useState('')
  const [session]=useState(()=>new FileSession()),generation=useRef(0),picker=useRef<HTMLInputElement>(null),inspection=useRef<AbortController|null>(null),job=useRef<ReturnType<typeof startPoster>|null>(null)
  useEffect(()=>()=>{generation.current++;inspection.current?.abort();job.current?.cancel();session.resetSession()},[session])
  function invalidate(){const old=job.current;job.current=null;old?.cancel();session.resetSession();setResult(null);setBusy(false);setTile(0);setError('')}
  function reset(){generation.current++;inspection.current?.abort();inspection.current=null;invalidate();setFile(null);setPages([]);setPage(1);setOptions(posterDefaults());setStatus('Choose a static PDF.');if(picker.current)picker.current.value=''}
  async function select(event:ChangeEvent<HTMLInputElement>){const chosen=event.target.files?.[0];reset();if(!chosen)return;const epoch=generation.current,controller=new AbortController();inspection.current=controller
    if(chosen.size>POSTER_LIMITS.bytes){setError('Choose a PDF under 50 MiB.');return}
    setStatus('Reading local source…')
    try{const item={displayName:sanitizeFileName(chosen.name),bytes:new Uint8Array(await chosen.arrayBuffer())};if(generation.current!==epoch)return;const found=await inspectPosterSource(item,controller.signal);if(generation.current!==epoch)return;setFile(item);setPages(found);setStatus('Source ready. Review the tile layout.')}
    catch(err){if(generation.current===epoch){setError((err as Error).message);setStatus('No source accepted.')}}
  }
  function change(patch:Partial<PosterOptions>){invalidate();setOptions(prev=>({...prev,...patch}))}
  let plan:PosterPlan|undefined,configuration=''
  if(pages[page-1])try{plan=planPoster(pages[page-1],options)}catch(err){configuration=(err as Error).message}
  function create(){if(!plan||!file||busy)return;invalidate();setBusy(true);setStatus('Preparing verified poster copy…');const next=startPoster({file,page,options},{onProgress:p=>{if(job.current===next)setStatus(p.detail??'Preparing poster…')}});job.current=next;session.jobs.track(next)
    void next.completion.then(()=>{if(job.current!==next)return;setBusy(false);setResult(next.result??null);setError(next.error?.message??'');setStatus(next.result?'Verified poster sheets ready.':next.state==='cancelled'?'Creation cancelled.':'No poster copy prepared.')})
  }
  function download(){if(!result?.output.verified)return;const out=result.output,stored=session.listOutputs()[0]??session.addOutput(out.name,out.mimeType,out.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.click()}
  const current=plan?.tiles[tile]
  return <><header><p><strong>Local-only verification candidate · not published in the tool catalog</strong></p><h1>Poster tiling</h1><p>Divide one visible source page over overlapping printable sheets. The original PDF is unchanged. Only the selected visible page is tiled as artwork. This is visual clipping: shared PDF resources and hidden source content can remain embedded and may be recoverable. This is not redaction or confidential content isolation. Use unsigned static input; detected unsupported page or catalog declarations and page-linked structures can cause refusal. These checks are not exhaustive detection of nested layers or hidden objects. No printer is connected or controlled.</p></header>
    <section><label>Choose a static PDF<input ref={picker} type="file" accept=".pdf,application/pdf" onChange={event=>void select(event)}/></label><div className="actions"><button type="button" onClick={reset}>Start over</button></div><p role="status">{status}</p>{file?<p>Selected: {file.displayName}</p>:null}{error?<p role="alert" className="warning">{error}</p>:null}</section>
    {file&&pages.length?<><section><h2>Paper, scale and overlap</h2><fieldset disabled={busy}><div className="settings"><label>Source page<select aria-label="Source page" value={page} onChange={e=>{invalidate();setPage(Number(e.target.value))}}>{pages.map((g,i)=><option value={i+1} key={i}>{i+1} · {f(g.width)} × {f(g.height)} pt</option>)}</select></label>
      <label>Paper size<select aria-label="Paper size" value={options.paper} onChange={e=>change({paper:e.target.value as PosterOptions['paper']})}><option value="letter">US Letter</option><option value="a4">A4</option></select></label>
      <label>Orientation<select aria-label="Orientation" value={options.landscape?'landscape':'portrait'} onChange={e=>change({landscape:e.target.value==='landscape'})}><option>portrait</option><option>landscape</option></select></label>
      {([['scalePercent','Scale (%)',25,400],['margin','Margin (pt)',18,72],['overlap','Overlap (pt)',0,144]] as const).map(([key,label,min,max])=><label key={key}>{label}<input type="number" step="any" min={min} max={max} value={Number.isFinite(options[key])?options[key]:''} onChange={e=>change({[key]:e.target.valueAsNumber})}/></label>)}
      <label className="field"><input type="checkbox" checked={options.marks} onChange={e=>change({marks:e.target.checked})}/>Cut and registration marks</label></div></fieldset>{configuration?<p role="alert">{configuration}</p>:null}</section>
    {plan&&current?<section><h2>Review tiled poster</h2><p data-testid="poster-summary">{plan.rows} rows × {plan.columns} columns · {plan.tiles.length} sheets · {f(plan.width)} × {f(plan.height)} pt at {options.scalePercent}% · {f(plan.overlap)} pt overlap between adjacent tiles.</p><div className="preview"><div><h3>Source and tile bounds</h3><SourceCanvas key={page} bytes={file.bytes} page={page} geometry={pages[page-1]} plan={plan}/></div><div><h3>Print sheet geometry preview</h3><label>Review sheet<select aria-label="Review sheet" value={tile} onChange={e=>setTile(Number(e.target.value))}>{plan.tiles.map((t,i)=><option key={i} value={i}>Sheet {t.index} · row {t.row+1}, column {t.column+1}</option>)}</select></label><svg className="sheet" viewBox={`0 0 ${plan.paperWidth} ${plan.paperHeight}`} role="img" aria-label="Sheet artwork bounds and cut guides"><rect data-testid="sheet-art" x={plan.margin} y={plan.margin} width={current.width} height={current.height} fill="#c5d8ff" stroke="#26498f" strokeWidth="1"/>{current.marks.map((m,i)=><line key={i} data-testid="sheet-guide" data-kind={m.kind} x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} stroke="#000" strokeWidth={m.kind==='cut'?1.5:1}/>)}</svg><p>Artwork area {f(current.width)} × {f(current.height)} pt. Schematic sheet preview, not a physical printer proof.</p></div></div>
      <p>Print one PDF page per sheet at actual size (100%) and matching stock/orientation. Do not select poster or N-up again in the print dialog. Sheets are top-to-bottom, left-to-right. Use the registration ticks to align the overlap; when trimming, cut at the longer guide on the later sheet’s left/top overlap. Test one sheet before a print run; driver scaling and printer margins vary.</p>
      <div className="actions"><button disabled={busy} onClick={create}>Create verified poster PDF</button>{busy?<button onClick={()=>job.current?.cancel()}>Cancel creation</button>:null}{result?.output.verified?<button onClick={download}>Download poster PDF</button>:null}</div>
    </section>:null}</>:null}
  </>
}
