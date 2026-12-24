import { useEffect,useRef,useState } from 'react'
import { useLocale } from '../i18n'
import { formatPageCopyGuardMessage } from '../engines/pageCopyGuard'
import { FileSelection,type WorkspaceFile } from './FileSelection'
import { CancelledPanel,FailurePanel,PreviewPanel,ProcessingPanel,ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { usePanelHeading } from './usePanelHeading'
import { inspectBookmarkSplitSource,planBookmarkSplit,startBookmarkSplit,type BookmarkSplitSource,type BookmarkSplitInput,type BookmarkPart } from '../tools/bookmarkSplit'
import { FileSession } from '../session/fileSession'
import { toolError,type ToolError } from '../registry'
import type { Job,JobProgress,JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'

export function BookmarkSplitTool({onBack,onExit}:{onBack():void;onExit?:()=>void}){
  const {locale}=useLocale()
  const text=(en:string,de:string,es:string)=>locale==='de'?de:locale==='es'?es:en
  const heading=usePanelHeading()
  const [files,setFiles]=useState<WorkspaceFile[]>([])
  const [depth,setDepth]=useState(1)
  const [source,setSource]=useState<{id:number;data?:BookmarkSplitSource;error?:ToolError}|null>(null)
  const [state,setState]=useState<JobState|null>(null)
  const [progress,setProgress]=useState<JobProgress>({fraction:0})
  const [result,setResult]=useState<VerifiedOutput|null>(null)
  const [failure,setFailure]=useState<ToolError|null>(null)
  const [session]=useState(()=>new FileSession())
  const job=useRef<Job<BookmarkSplitInput,VerifiedOutput>|null>(null)
  const selected=files.find(file=>!file.error)
  const current=selected&&source?.id===selected.id?source:null
  const phase=phaseFromJobState(state)
  useEffect(()=>()=>{job.current=null;session.resetSession()},[session])
  function adjust(){
    job.current=null;session.resetSession();setState(null);setResult(null);setFailure(null);setProgress({fraction:0})
  }
  function changeFiles(next:WorkspaceFile[]){
    adjust();setFiles(next);setSource(null);setDepth(1)
  }
  const reset=()=>changeFiles([])
  useEffect(()=>{
    if(!selected)return
    const controller=new AbortController()
    void inspectBookmarkSplitSource(selected.bytes,controller.signal).then(data=>{
      if(!controller.signal.aborted)setSource({id:selected.id,data})
    }).catch((error:ToolError)=>{
      if(!controller.signal.aborted)setSource({id:selected.id,error:error?.code?.startsWith('E-')?error:toolError('E-INPUT-03','The PDF bookmarks could not be inspected.','retry-file')})
    })
    return()=>controller.abort()
  },[selected])

  function formatError(message:string):string{
    const messages:Record<string,[string,string]>={
      'This PDF contains a digital signature indicator. Use an unsigned copy.':['Diese PDF-Datei enthält Hinweise auf eine digitale Signatur. Verwende eine unsignierte Kopie.','Este PDF contiene un indicio de firma digital. Usa una copia sin firma.'],
      'The PDF source stream or object structure cannot be safely rewritten. Choose a different PDF.':['Die Quelldaten oder Objektstruktur können nicht sicher neu geschrieben werden. Wähle eine andere PDF-Datei.','No se pueden reescribir de forma segura los datos o la estructura del PDF original. Elige otro PDF.'],
      'A bookmark PDF failed independent page-content verification.':['Die unabhängige Prüfung der Seiteninhalte eines Teil-PDFs ist fehlgeschlagen.','Falló la verificación independiente del contenido de un PDF resultante.'],
      'The PDF page-content preservation check exceeds the supported inspection limit.':['Die Prüfung der Seiteninhalte überschreitet das unterstützte Prüflimit.','La comprobación de conservación del contenido supera el límite compatible.'],
      'Use an unsigned PDF with plain pages and local explicit bookmark destinations. Named, remote, scripted or ambiguous actions and unsupported document features are not accepted.':['Verwende ein unsigniertes PDF mit einfachen Seiten und expliziten lokalen Lesezeichenzielen. Benannte, externe, skriptbasierte oder mehrdeutige Aktionen und nicht unterstützte Dokumentfunktionen werden abgelehnt.','Usa un PDF sin firma, con páginas simples y destinos locales explícitos. No se admiten acciones con nombre, remotas, con scripts o ambiguas ni funciones de documento no compatibles.'],
      'The PDF readers could not agree on the bookmark destinations.':['Die PDF-Programme konnten sich bei den Lesezeichenzielen nicht einigen.','Los lectores de PDF no coincidieron en los destinos de los marcadores.'],
      'This PDF has no supported bookmarks.':['Dieses PDF hat keine unterstützten Lesezeichen.','Este PDF no tiene marcadores compatibles.'],
      'Choose a bookmark depth with at least one entry.':['Wähle eine Lesezeichenebene mit mindestens einem Eintrag.','Elige un nivel de marcadores que tenga al menos una entrada.'],
      'The selected bookmark depth contains duplicate, unresolved or out-of-order page targets. Choose a different depth or correct the bookmarks.':['Die Lesezeichenebene enthält doppelte, unauflösbare oder falsch geordnete Seitenziele. Wähle eine andere Ebene oder korrigiere die Lesezeichen.','El nivel seleccionado contiene destinos de página duplicados, sin resolver o fuera de orden. Elige otro nivel o corrige los marcadores.'],
      'This bookmark depth would produce only one PDF. Choose another depth or use the ordinary Split tool.':['Diese Lesezeichenebene würde nur ein PDF erzeugen. Wähle eine andere Ebene oder das normale Teilungswerkzeug.','Este nivel produciría un solo PDF. Elige otro nivel o utiliza la herramienta de división normal.'],
      'The combined bookmark PDFs exceed the 50 MiB output limit. Use a smaller source or a shallower depth.':['Alle Teil-PDFs zusammen überschreiten das Ausgabelimit von 50 MiB. Verwende eine kleinere Quelldatei oder eine höhere Lesezeichenebene.','Los PDF resultantes superan en total los 50 MiB. Usa un PDF más pequeño o un nivel menos profundo.'],
      'The bookmark ZIP failed independent entry verification.':['Die unabhängige Prüfung der ZIP-Einträge ist fehlgeschlagen.','Falló la verificación independiente de los archivos del ZIP.'],
      'A bookmark PDF failed page-count verification.':['Die Prüfung der Seitenzahl eines Teil-PDFs ist fehlgeschlagen.','Falló la verificación del número de páginas de un PDF resultante.'],
      'The PDF bookmarks could not be inspected.':['Die PDF-Lesezeichen konnten nicht geprüft werden.','No se pudieron inspeccionar los marcadores del PDF.'],
    }
    const translated=messages[message]
    return translated?text(message,...translated):formatPageCopyGuardMessage(message,locale)
  }

  let plan:BookmarkPart[]|undefined,configurationError:ToolError|undefined
  if(current?.data){try{plan=planBookmarkSplit(current.data,depth)}catch(error){configurationError=error as ToolError}}
  const levels=current?.data?Array.from(new Set(current.data.bookmarks.map(bookmark=>bookmark.depth))).sort((a,b)=>a-b):[]
  const canRun=Boolean(selected&&plan)
  const warning=text('Bookmarks determine section boundaries only. The new PDFs contain the corresponding pages; original outlines and unrelated document metadata are not copied. Use a plain, unsigned PDF. This mode rejects all page annotations, including external links. New PDFs are not redaction or sanitization; shared resources or hidden data may remain. Review before sharing.','Lesezeichen bestimmen nur die Abschnittsgrenzen. Die neuen PDFs enthalten die entsprechenden Seiten; ursprüngliche Lesezeichen und andere Dokumentmetadaten werden nicht kopiert. Verwende ein einfaches, unsigniertes PDF. Dieser Modus lehnt alle Seitenanmerkungen ab, einschließlich externer Links. Neue PDFs sind keine Schwärzung oder Bereinigung; gemeinsame Ressourcen oder verborgene Daten können erhalten bleiben. Prüfe die Datei vor der Weitergabe.','Los marcadores solo determinan los límites de las secciones. Los PDF nuevos contienen las páginas correspondientes; no se copian los marcadores originales ni otros metadatos del documento. Usa un PDF simple y sin firma. Este modo rechaza todas las anotaciones de página, incluidos los enlaces externos. Los PDF nuevos no son una redacción ni una limpieza segura; pueden conservar recursos compartidos o datos ocultos. Revisa antes de compartir.')
  function run(){
    if(!selected||!plan)return
    adjust()
    const next=startBookmarkSplit({file:{displayName:selected.displayName,bytes:selected.bytes},depth},{
      onProgress:value=>{if(job.current===next)setProgress(value)},
      onState:value=>{if(job.current===next)setState(value)},
    })
    job.current=next;session.jobs.track(next);setState(next.state)
    void next.completion.then(()=>{if(job.current===next){if(next.result)setResult(next.result);if(next.error)setFailure(next.error)}})
  }
  function download(output:VerifiedOutput){
    if(!output.verified)return
    const file=session.listOutputs().find(item=>item.name===output.name)??session.addOutput(output.name,output.mimeType,output.bytes)
    const link=document.createElement('a');link.href=session.objectUrlFor(file.id);link.download=file.name;link.click()
  }

  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading" ref={heading} tabIndex={-1}>{text('Split PDF by bookmarks','PDF nach Lesezeichen teilen','Dividir PDF por marcadores')}</h1>
      <p className="tool-subtitle">{text('Use local bookmark headings to split a PDF into ordered sections.','Teile ein PDF anhand lokaler Lesezeichen in geordnete Abschnitte.','Usa los títulos de marcadores locales para dividir un PDF en secciones ordenadas.')}</p>
    </header>
    <p className="panel-hint" role="note">{warning}</p>
    {phase==='configure'?<>
      {!files.length?<button type="button" className="btn-ghost" onClick={onBack}>{text('Back to ordinary Split','Zurück zur normalen Teilung','Volver a la división normal')}</button>:null}
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      {selected&&!current?<p role="status">{text('Checking PDF bookmarks…','PDF-Lesezeichen werden geprüft …','Verificando los marcadores del PDF…')}</p>:null}
      {current?.error?<p role="alert">{formatError(current.error.message)}</p>:null}
      {current?.data?<section className="panel" aria-label={text('Bookmark split settings','Lesezeicheneinstellungen','Configuración de marcadores')}>
        <h2 className="panel-title">{text('Choose a bookmark depth','Lesezeichenebene wählen','Elige un nivel de marcadores')}</h2>
        <div className="split-field"><label htmlFor="bookmark-depth">{text('Bookmark depth','Lesezeichenebene','Nivel de marcadores')}</label>
          <select id="bookmark-depth" value={depth} onChange={event=>setDepth(Number(event.target.value))} aria-invalid={Boolean(configurationError)}>
            {levels.map(level=><option key={level} value={level}>{level===1?text('1 — Top-level bookmarks','1 — Oberste Lesezeichenebene','1 — Marcadores de primer nivel'):text(`Level ${level}`,`Ebene ${level}`,`Nivel ${level}`)}</option>)}
          </select>
        </div>
        <p className="panel-hint">{text('Only the selected level supplies section boundaries; any pages before the first bookmark form a separate opening part. Filenames are sanitized and prefixed by position to distinguish repeated headings.','Nur die ausgewählte Ebene bestimmt die Abschnittsgrenzen. Seiten vor dem ersten Lesezeichen bilden einen eigenen Anfangsteil. Bereinigte Dateinamen erhalten eine Positionsnummer, um gleiche Überschriften zu unterscheiden.','Solo el nivel seleccionado determina los límites. Las páginas previas al primer marcador forman una parte inicial. Los nombres se limpian y llevan un prefijo numérico para distinguir títulos repetidos.')}</p>
        {configurationError?<p role="status">{formatError(configurationError.message)}</p>:null}
      </section>:null}
      {plan?<section className="panel" aria-label={text('Bookmark section preview','Abschnittsvorschau','Vista previa de secciones')}>
        <h2 className="panel-title">{text('Review ranges and filenames','Seitenbereiche und Dateinamen prüfen','Revisa rangos y nombres')}</h2>
        <ul className="panel-details" style={{maxHeight:'20rem',overflow:'auto',overflowWrap:'anywhere'}} aria-label={text('Planned PDF parts','Geplante PDF-Teile','Partes PDF previstas')} tabIndex={0}>
          {plan.map(part=><li key={part.name}>{part.name} · {text('Pages','Seiten','Páginas')} {part.start}–{part.end}</li>)}
        </ul>
      </section>:null}
      <PreviewPanel title={text('Create a ZIP of PDF sections','ZIP-Datei mit PDF-Abschnitten erstellen','Crear un ZIP de secciones PDF')}
        summary={plan?text(`Create ${plan.length} PDFs from ${current?.data?.pageCount} pages in their original order.`,`${plan.length} PDFs aus ${current?.data?.pageCount} Seiten in ursprünglicher Reihenfolge erstellen.`,`Crear ${plan.length} PDF a partir de ${current?.data?.pageCount} páginas en su orden original.`):text('Choose a supported PDF and a valid depth.','Wähle ein unterstütztes PDF und eine gültige Ebene.','Elige un PDF compatible y un nivel válido.')}
        actionLabel={text('Split at bookmarks','An Lesezeichen teilen','Dividir en los marcadores')} onConfirm={run} onCancel={onExit} disabled={!canRun}
        disabledReason={text('A supported PDF and valid bookmark ranges are required.','Ein unterstütztes PDF und gültige Lesezeichenbereiche sind erforderlich.','Se necesita un PDF compatible y rangos de marcadores válidos.')}/>
    </>:null}
    {phase==='processing'?<ProcessingPanel label={text('Splitting and checking bookmark sections','Lesezeichenabschnitte werden geteilt und geprüft','Dividiendo y verificando secciones de marcadores')} progress={progress} onCancel={()=>job.current?.cancel()}/>:null}
    {phase==='result'&&result?<ResultPanel outputs={[result]} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onReset={reset} onContinue={onExit} downloadNote={warning}/>:null}
    {phase==='failed'&&failure?<FailurePanel error={failure} formatError={formatError} onRetry={adjust} onReset={reset}/>:null}
    {phase==='cancelled'?<CancelledPanel onReset={reset} onAdjust={adjust}/>:null}
  </div>
}
