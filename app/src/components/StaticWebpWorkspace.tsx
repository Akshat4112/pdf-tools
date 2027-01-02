import {useEffect,useRef,useState} from 'react'
import {flushSync} from 'react-dom'
import {StaticWebpError} from '../engines/staticWebpCandidate'
import {prepareStaticWebpWorkspace,webpSelectionIssue,type PreparedWebpImage,type WebpSelectionIssue} from '../tools/staticWebpWorkspace'
import {sanitizeFileName} from '../security/fileNames'
import type {PageLocale} from '../lib/localizedRoutes'

const COPY={
 en:{heading:'Prepare static WebP images',intro:'Limited opt-in: single-frame static VP8/VP8L WebP only. GIF (including animation), BMP, TIFF (including multiple pages), HEIC, animated WebP and WebP with ICC, EXIF or XMP metadata are unsupported. Convert them to JPG or PNG first; no first frame or page is silently selected.',limits:'12 images · 8 MiB each · 16 MiB encoded total · 4096 pixels per side · 4 million pixels per image · 8 million pixels total · 36 MiB normalized PNG total.',scope:'The browser makes PNG copies with the admitted dimensions and alpha; the source encoding is not preserved, and color fidelity is not certified. WebP with embedded color or orientation metadata is refused. Files are local; PDF pages composite transparent areas on white. Native decode is not interruptible and this is not a hard device-memory guarantee.',choose:'Choose static WebP images',prepare:'Prepare PNG copies',back:'Back to JPG/PNG (clears WebP selection)',clear:'Clear WebP selection',cancel:'Cancel WebP preparation',selected:'Review this batch. No images decoded yet.',working:'Checking the batch and preparing PNG copies…',cancelling:'Cancellation requested. Waiting for native decoder cleanup…',cancelled:'Cancelled. No PNG copies added.',failed:'No PNG copies added.',format:'Choose only WebP files in this mode. Other formats are unsupported here.',limitsError:'The WebP selection exceeds the displayed limits.',animation:'Animated WebP is unsupported. Export a still frame to PNG.',profile:'This WebP has unsupported metadata, a color profile or container features. Export a static PNG first.',container:'The WebP container or frame header is damaged.',decode:'The browser could not prepare matching PNG copies. Try again or convert to PNG first.'},
 de:{heading:'Statische WebP-Bilder vorbereiten',intro:'Begrenzte optionale Funktion: nur statische VP8/VP8L-WebP-Bilder mit einem Einzelbild. GIF (auch animiert), BMP, TIFF (auch mehrseitig), HEIC, animierte WebP und WebP mit ICC-, EXIF- oder XMP-Metadaten werden nicht unterstützt. Wandle sie zuerst in JPG oder PNG um; es wird nicht automatisch ein erstes Bild oder eine erste Seite ausgewählt.',limits:'12 Bilder · je 8 MiB · 16 MiB kodiert insgesamt · 4096 Pixel pro Seite · 4 Millionen Pixel je Bild · 8 Millionen Pixel insgesamt · 36 MiB normalisierte PNG insgesamt.',scope:'Der Browser erstellt PNG-Kopien mit den geprüften Abmessungen und Transparenz. Die Originalkodierung bleibt nicht erhalten und die Farbtreue ist nicht zertifiziert. WebP mit eingebetteten Farb- oder Ausrichtungsmetadaten wird abgelehnt. Dateien bleiben lokal; transparente Bereiche im PDF sind weiß. Die native Dekodierung ist nicht unterbrechbar und es gibt keine Garantie für den Gerätespeicher.',choose:'Statische WebP-Bilder auswählen',prepare:'PNG-Kopien vorbereiten',back:'Zurück zu JPG/PNG (entfernt die WebP-Auswahl)',clear:'WebP-Auswahl entfernen',cancel:'WebP-Vorbereitung abbrechen',selected:'Prüfe diese Auswahl. Es wurden noch keine Bilder dekodiert.',working:'Auswahl wird geprüft und PNG-Kopien werden vorbereitet …',cancelling:'Abbruch angefordert. Warte auf die Freigabe des nativen Dekoders …',cancelled:'Abgebrochen. Keine PNG-Kopien hinzugefügt.',failed:'Keine PNG-Kopien hinzugefügt.',format:'Wähle in diesem Modus nur WebP-Dateien. Andere Formate werden hier nicht unterstützt.',limitsError:'Die WebP-Auswahl überschreitet die angezeigten Grenzen.',animation:'Animierte WebP werden nicht unterstützt. Exportiere ein Einzelbild als PNG.',profile:'Diese WebP-Datei enthält nicht unterstützte Metadaten, ein Farbprofil oder Containermerkmale. Exportiere zuerst ein statisches PNG.',container:'Der WebP-Container oder Bildheader ist beschädigt.',decode:'Der Browser konnte keine passenden PNG-Kopien vorbereiten. Erneut versuchen oder zuerst in PNG umwandeln.'},
 es:{heading:'Preparar imágenes WebP estáticas',intro:'Opción limitada: solo WebP VP8/VP8L estáticas de un fotograma. No se admiten GIF (incluidos los animados), BMP, TIFF (incluidos los multipágina), HEIC, WebP animadas ni WebP con metadatos ICC, EXIF o XMP. Convierte esos archivos primero a JPG o PNG; nunca se elige automáticamente el primer fotograma o página.',limits:'12 imágenes · 8 MiB cada una · 16 MiB codificados en total · 4096 píxeles por lado · 4 millones de píxeles por imagen · 8 millones de píxeles en total · 36 MiB de PNG normalizados en total.',scope:'El navegador crea copias PNG con las dimensiones verificadas y la transparencia; no conserva la codificación original ni certifica la fidelidad del color. Se rechazan las WebP con metadatos de color u orientación. Los archivos permanecen en el dispositivo y las páginas PDF componen las zonas transparentes sobre blanco. La decodificación nativa no se puede interrumpir y no garantiza un límite estricto de memoria del dispositivo.',choose:'Seleccionar imágenes WebP estáticas',prepare:'Preparar copias PNG',back:'Volver a JPG/PNG (borra la selección WebP)',clear:'Borrar selección WebP',cancel:'Cancelar preparación WebP',selected:'Revisa esta selección. Aún no se ha decodificado ninguna imagen.',working:'Comprobando la selección y preparando copias PNG…',cancelling:'Cancelación solicitada. Esperando a liberar el decodificador nativo…',cancelled:'Cancelado. No se añadieron copias PNG.',failed:'No se añadieron copias PNG.',format:'Selecciona solo archivos WebP en este modo. Aquí no se admiten otros formatos.',limitsError:'La selección WebP supera los límites indicados.',animation:'No se admiten las WebP animadas. Exporta un fotograma fijo a PNG.',profile:'Esta WebP contiene metadatos, un perfil de color o características del contenedor no compatibles. Exporta primero una PNG estática.',container:'El contenedor WebP o la cabecera del fotograma están dañados.',decode:'El navegador no pudo preparar copias PNG coincidentes. Inténtalo de nuevo o convierte primero a PNG.'},
} as const
type Phase='choose'|'selected'|'working'|'cancelling'|'cancelled'|'failed'
type Issue=WebpSelectionIssue|StaticWebpError['reason']
export default function StaticWebpWorkspace({locale,onBack,onPrepared}:{locale:PageLocale;onBack:()=>void;onPrepared:(images:PreparedWebpImage[])=>void}){
 const c=COPY[locale], [files,setFiles]=useState<File[]>([]),[phase,setPhase]=useState<Phase>('choose'),[issue,setIssue]=useState<Issue|null>(null)
 const job=useRef<AbortController|null>(null),alive=useRef(true),heading=useRef<HTMLHeadingElement>(null)
 const busy=phase==='working'||phase==='cancelling'
 function cancel(){if(job.current){job.current.abort();setPhase('cancelling')}}
 function clear(){if(job.current){setFiles([]);setIssue(null);cancel();return}setFiles([]);setIssue(null);setPhase('choose')}
 useEffect(()=>{
  alive.current=true;heading.current?.focus()
  const onHide=()=>flushSync(clear)
  const onShow=(event:PageTransitionEvent)=>{if(event.persisted)flushSync(clear)}
  window.addEventListener('pagehide',onHide);window.addEventListener('pageshow',onShow)
  return()=>{alive.current=false;job.current?.abort();window.removeEventListener('pagehide',onHide);window.removeEventListener('pageshow',onShow)}
 },[])
 function select(next:File[]){
  if(job.current)return
  const error=webpSelectionIssue(next)
  setIssue(error);setFiles(error?[]:next);setPhase(error?'failed':'selected')
 }
 async function prepare(){
  if(!files.length||job.current)return
  const controller=new AbortController();job.current=controller;setIssue(null);setPhase('working')
  try{
   const output=await prepareStaticWebpWorkspace(files,controller.signal)
   if(!alive.current||job.current!==controller||controller.signal.aborted)return
   setFiles([]);onPrepared(output)
  }catch(error){
   if(!alive.current||job.current!==controller)return
   if(controller.signal.aborted){setFiles([]);setIssue(null);setPhase('cancelled')}
   else {setIssue(error instanceof StaticWebpError?error.reason:'decode');setPhase('failed')}
  }finally{
   if(job.current===controller){job.current=null;if(alive.current&&controller.signal.aborted){setFiles([]);setPhase('cancelled')}}
  }
 }
 const message=issue==='limits'?c.limitsError:issue==='animation'?c.animation:issue==='profile'?c.profile:issue==='container'?c.container:issue==='format'?c.format:issue==='decode'?c.decode:undefined
 return <section className="panel" aria-label={c.heading}>
  <h2 className="panel-title" ref={heading} tabIndex={-1}>{c.heading}</h2><p>{c.intro}</p><p className="panel-hint">{c.limits}</p><p className="panel-hint">{c.scope}</p>
  <label>{c.choose}<input type="file" accept=".webp,image/webp" multiple disabled={busy} onChange={event=>{const next=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';if(next.length)select(next)}}/></label>
  {files.length>0?<ol>{files.map((file,i)=><li key={i}>{sanitizeFileName(file.name,'image.webp')}</li>)}</ol>:null}
  <p role="status">{phase==='choose'?c.choose:phase==='selected'?c.selected:phase==='working'?c.working:phase==='cancelling'?c.cancelling:phase==='cancelled'?c.cancelled:c.failed}</p>
  {message?<p role="alert">{message}</p>:null}
  <div className="panel-actions">
   <button className="btn-primary" type="button" disabled={busy||!files.length} onClick={()=>void prepare()}>{c.prepare}</button>
   {busy?<button className="btn-ghost" type="button" disabled={phase==='cancelling'} onClick={cancel}>{c.cancel}</button>:null}
   <button className="btn-ghost" type="button" disabled={busy} onClick={clear}>{c.clear}</button>
   <button className="btn-ghost" type="button" disabled={busy} onClick={onBack}>{c.back}</button>
  </div>
 </section>
}
