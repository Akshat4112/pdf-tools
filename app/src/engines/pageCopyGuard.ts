import type { PDFDocument, PDFObject, PDFArray as PDFArrayType } from 'pdf-lib'
import { toolError } from '../registry'

export const PAGE_COPY_GUARD_MESSAGE = 'This PDF contains page-linked or unsupported structures that cannot be safely separated. No output was created. Internal page navigation and some annotation structures are unsupported in these operations. Choose a different file.'

export function formatPageCopyGuardMessage(message: string, locale: string): string {
  if (message === 'The page verification exceeds the local review limit. Use a smaller PDF.' || message === 'The PDF page-content preservation check exceeds the supported inspection limit.') {
    if (locale === 'de') return 'Die Seitenprüfung überschreitet das lokale Prüflimit. Verwende eine kleinere PDF-Datei.'
    if (locale === 'es') return 'La verificación de páginas supera el límite local. Usa un PDF más pequeño.'
    return message
  }
  if (message === 'The generated output does not match the reviewed page selection.') {
    if (locale === 'de') return 'Die erzeugte Ausgabe entspricht nicht der geprüften Seitenauswahl.'
    if (locale === 'es') return 'El archivo generado no coincide con la selección de páginas revisada.'
    return message
  }
  if (message !== PAGE_COPY_GUARD_MESSAGE) return message
  if (locale === 'de') return 'Diese PDF-Datei enthält Seitenverknüpfungen oder nicht unterstützte Strukturen, die nicht sicher getrennt werden können. Es wurde keine Ausgabe erstellt. Interne Seitennavigation und manche Anmerkungsstrukturen werden bei diesen Vorgängen nicht unterstützt. Wähle eine andere Datei.'
  if (locale === 'es') return 'Este PDF contiene enlaces entre páginas o estructuras no compatibles que no se pueden separar de forma segura. No se creó ningún archivo. La navegación interna entre páginas y algunas estructuras de anotaciones no son compatibles con estas operaciones. Utiliza otro archivo.'
  return message
}

export function pageCopyLimitations(locale: string): string {
  if (locale === 'de') return 'Neue PDF-Kopien sind keine Schwärzung oder Bereinigung. Nur einfache externe HTTP(S)-Link-Anmerkungen werden auf Seiten unterstützt, die in die Ausgabe kopiert werden. Formularfelder, Markierungen, Notizen, interne Links und andere Anmerkungen auf diesen Seiten führen zur Ablehnung. Gemeinsame Ressourcen oder verborgene Daten können erhalten bleiben; prüfe die Datei vor der Weitergabe.'
  if (locale === 'es') return 'Las copias de PDF no son una redacción ni una limpieza segura. Solo se admiten anotaciones de enlaces externos HTTP(S) sencillos en las páginas que se copian al resultado. Los campos de formulario, resaltados, notas, enlaces internos y otras anotaciones en esas páginas provocan el rechazo. Pueden conservar recursos compartidos o datos ocultos; revisa el archivo antes de compartirlo.'
  return 'New PDF copies are not redaction or sanitization. Only simple external HTTP(S) link annotations are supported on pages copied into the result. Form fields, highlights, notes, internal links and other annotations on those pages cause refusal. Shared resources or hidden data may remain; review the file before sharing.'
}

/** Guard the graph pdf-lib will copy, including indirect objects and inherited
 * page attributes. Its copier omits a page's Parent but recursively follows
 * other references, including annotation destinations. Internal navigation references must not be copied, even where membership
 * includes the target, because they are not reliably remapped. This is intentionally
 * not a general sanitization or hidden-data inspection feature. */
export function assertPageCopyGraph(doc: PDFDocument, indices: readonly number[], lib: typeof import('pdf-lib')): void {
  const { PDFName, PDFPageLeaf, PDFPageTree, PDFRef, PDFDict, PDFArray, PDFStream, PDFNumber, PDFString, PDFHexString } = lib
  const fail = () => { throw toolError('E-INPUT-03', PAGE_COPY_GUARD_MESSAGE, 'retry-file') }
  const pages = doc.getPages()
  if (indices.some(index => !Number.isInteger(index) || index < 0 || index >= pages.length)) fail()
  const allowed = new Set(indices.map(index => pages[index].node))
  const typeKey = PDFName.of('Type')
  const parentKey = PDFName.of('Parent')
  const pending: PDFObject[] = [...allowed]
  const annotationOwner = new Map<PDFObject, PDFObject>()
  const multiplicity = new Map<number, number>()
  for (const index of indices) multiplicity.set(index, (multiplicity.get(index) ?? 0) + 1)
  const seen = new Set<PDFObject>()
  // Avoid spending unbounded time on maliciously large object graphs.
  const MAX_OBJECTS = 250_000
  const add = (value: PDFObject) => {
    // The copier does not reliably remap direct or indirect page destinations.
    if (value instanceof PDFPageLeaf) fail()
    pending.push(value)
  }
  const simpleLink = (annotation: import('pdf-lib').PDFDict) => {
    const get = (key: string) => doc.context.lookup(annotation.get(PDFName.of(key)))
    const keys = new Set(['/Type','/Subtype','/Rect','/A','/Border','/C','/F','/H','/QuadPoints'])
    if (annotation.keys().some(key => !keys.has(key.toString())) || get('Subtype') !== PDFName.of('Link')) fail()
    if (get('Type') && get('Type') !== PDFName.of('Annot')) fail()
    const numbers = (key: string, required=false, length?:number) => {
      const value=get(key)
      if (!value && !required) return
      if (!(value instanceof PDFArray)) fail()
      const array=value as PDFArrayType
      if ((length !== undefined && array.size() !== length) || array.size() > 64 || array.asArray().some(v=>!(v instanceof PDFNumber) || !Number.isFinite(v.asNumber()))) fail()
    }
    numbers('Rect',true,4); numbers('Border'); numbers('C'); numbers('QuadPoints')
    const flags=get('F'); if (flags && (!(flags instanceof PDFNumber) || !Number.isSafeInteger(flags.asNumber()))) fail()
    const highlight=get('H'); if (highlight && !['/N','/I','/O','/P'].includes(highlight.toString())) fail()
    const action=get('A')
    if (!(action instanceof PDFDict)) fail()
    const a=action as import('pdf-lib').PDFDict
    if (a.keys().some(k=>!['/Type','/S','/URI'].includes(k.toString())) || doc.context.lookup(a.get(PDFName.of('S'))) !== PDFName.of('URI')) fail()
    const type=doc.context.lookup(a.get(PDFName.of('Type')))
    if (type && type !== PDFName.of('Action')) fail()
    const uri=doc.context.lookup(a.get(PDFName.of('URI')))
    if (!(uri instanceof PDFString || uri instanceof PDFHexString)) fail()
    const text=(uri as import('pdf-lib').PDFString | import('pdf-lib').PDFHexString).decodeText()
    if (text.length>4096 || !['https:','http:'].includes(new URL(text).protocol)) fail()
  }
  try {
    // Build ownership from *every* physical source page, including excluded
    // pages. Referencing an omitted annotation must never import its graph.
    let annotationCount=0
    for (const index of pages.keys()) {
      const leaf = pages[index].node
      const raw = leaf.get(PDFName.of('Annots'))
      if (!raw) continue
      const annots = doc.context.lookup(raw)
      if (!(annots instanceof PDFArray)) fail()
      if ((annots as PDFArrayType).size() && (multiplicity.get(index) ?? 0) > 1) fail()
      for (const ref of (annots as PDFArrayType).asArray()) {
        const annotation = doc.context.lookup(ref)
        if (!(annotation instanceof PDFDict)) fail()
        if (++annotationCount > MAX_OBJECTS || annotationOwner.has(annotation!)) fail()
        annotationOwner.set(annotation!, leaf)
        if (allowed.has(leaf)) simpleLink(annotation as import('pdf-lib').PDFDict)
      }
    }
    while (pending.length) {
      const object = pending.pop()!
      if (seen.has(object)) continue
      seen.add(object)
      if (seen.size > MAX_OBJECTS) fail()
      if (object instanceof PDFRef) {
        const target = doc.context.lookup(object)
        if (!target) fail()
        if (target instanceof PDFPageLeaf) fail()
        add(target!)
      } else if (object instanceof PDFPageLeaf) {
        if (!allowed.has(object)) fail()
        // Match PDFObjectCopier: parent's entries are not copied as a tree,
        // but inherited Resources, MediaBox, CropBox, and Rotate are.
        for (const [key, value] of object.entries()) if (key !== parentKey) add(value)
        for (const inherited of PDFPageLeaf.InheritableEntries) {
          const key = PDFName.of(inherited)
          const value = object.getInheritableAttribute(key)
          if (!object.get(key) && value) add(value)
        }
      } else if (object instanceof PDFDict) {
        // A generic dictionary marked as a page or page tree could be copied
        // without the leaf-specific Parent removal. Do not follow it.
        const type = doc.context.lookup(object.get(typeKey))
        if (object instanceof PDFPageTree || type === PDFName.of('Page') || type === PDFName.of('Pages')) fail()
        const owner = annotationOwner.get(object)
        if ((owner && !allowed.has(owner as import('pdf-lib').PDFPageLeaf)) || (!owner && type === PDFName.of('Annot'))) fail()
        for (const [,value] of object.entries()) add(value)
        if (doc.context.lookup(object.get(PDFName.of('S'))) === PDFName.of('GoTo')) fail()
      } else if (object instanceof PDFArray) {
        for (const value of object.asArray()) add(value)
      } else if (object instanceof PDFStream) {
        add(object.dict)
      }
      if (pending.length > MAX_OBJECTS) fail()
    }
  } catch { fail() }
}

/** Delete previously rewrote the original graph; a fresh-copy operation cannot
 * preserve document-level features that depend on the complete page tree.
 * Refuse unsupported structures rather than silently discarding them. */
export function assertDeleteCopySupported(doc: PDFDocument, lib: typeof import('pdf-lib')): void {
  const { PDFName, PDFDict, PDFArray, PDFStream, PDFRef } = lib
  const fail = () => { throw toolError('E-INPUT-03', PAGE_COPY_GUARD_MESSAGE, 'retry-file') }
  const catalogKeys = new Set(['/Type','/Pages','/Version','/Lang','/Metadata','/Info','/ViewerPreferences','/PageLayout','/PageMode'])
  if (doc.catalog.keys().some(key => !catalogKeys.has(key.toString()))) fail()
  const pending: PDFObject[] = doc.context.enumerateIndirectObjects().map(([,object]) => object)
  const seen = new Set<PDFObject>()
  try {
    while (pending.length) {
      const object = pending.pop()!
      if (seen.has(object)) continue
      seen.add(object)
      if (seen.size > 250_000 || pending.length > 250_000) fail()
      if (object instanceof PDFDict) {
        const type = doc.context.lookup(object.get(PDFName.of('Type')))?.toString()
        const subtype = doc.context.lookup(object.get(PDFName.of('Subtype')))?.toString()
        const action = doc.context.lookup(object.get(PDFName.of('S')))?.toString()
        if (['/Sig','/DocTimeStamp','/OCG','/OCMD'].includes(type ?? '') || subtype === '/Widget' || action === '/GoTo' || object.has(PDFName.of('FT')) || object.has(PDFName.of('ByteRange')) || object.has(PDFName.of('OC')) || object.has(PDFName.of('Dest')) || object.has(PDFName.of('StructParent')) || object.has(PDFName.of('StructParents'))) fail()
        for (const [,value] of object.entries()) if (!(value instanceof PDFRef)) pending.push(value)
      } else if (object instanceof PDFArray) {
        for (const value of object.asArray()) if (!(value instanceof PDFRef)) pending.push(value)
      } else if (object instanceof PDFStream) pending.push(object.dict)
    }
  } catch { fail() }
}
