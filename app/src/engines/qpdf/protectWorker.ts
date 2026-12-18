import createQpdf, { type QpdfInstance } from '@neslinesli93/qpdf-wasm'
import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url&no-inline'
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject } from 'pdf-lib'
import { QUOTAS } from '../../registry'
import {
  encryptionArgs, validateProtectionSettings,
  type ProtectionErrorKey, type ProtectionReply, type ProtectionRequest,
} from './protectProtocol'

const sourcePath = '/source.pdf'
const resultPath = '/protected.pdf'
const maximumOutputBytes = 2 * QUOTAS.maxInputBytes
type FileSystem = QpdfInstance['FS'] & {
  writeFile(path: string, input: Uint8Array): void
  unlink(path: string): void
  stat(path: string): { size: number }
}
const key = PDFName.of
const type = key('Type')
const fieldType = key('FT')
const signature = key('Sig')
const byteRange = key('ByteRange')
const sigFlags = key('SigFlags')

function inputStatus(doc: PDFDocument): ProtectionErrorKey | undefined {
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt) return 'encrypted'
  if (doc.catalog.has(key('Perms'))) return 'signed'
  // Inspect direct containers as well as indirect objects (already enumerated).
  // Do not chase references: this bounded walk handles cycles and refuses ambiguity.
  const seen = new Set<PDFObject>()
  const pending = doc.context.enumerateIndirectObjects().map(([, object]) => object)
  if (pending.length > 200_000) return 'oversize'
  while (pending.length > 0) {
    const object = pending.pop()!
    if (!(object instanceof PDFDict || object instanceof PDFArray) || seen.has(object)) continue
    seen.add(object)
    if (seen.size > 200_000) return 'oversize'
    if (object instanceof PDFDict) {
      if (object.lookup(type) === signature || object.lookup(fieldType) === signature ||
          object.has(byteRange) || object.has(sigFlags)) return 'signed'
      for (const value of object.values()) pending.push(value)
    } else {
      for (let i = 0; i < object.size(); i++) pending.push(object.get(i))
    }
    if (pending.length > 200_000) return 'oversize'
  }
  const pages = doc.getPageCount()
  if (!pages) return 'invalid'
  if (pages > QUOTAS.maxPages) return 'oversize'
}

async function protect(request: ProtectionRequest): Promise<ProtectionReply> {
  const { input } = request
  if (!globalThis.isSecureContext || typeof globalThis.crypto?.getRandomValues !== 'function' ||
      typeof WebAssembly === 'undefined') return { error: 'unsupported' }
  if (!(input instanceof Uint8Array) || !input.byteLength) return { error: 'invalid' }
  if (input.byteLength > QUOTAS.maxInputBytes) return { error: 'oversize' }
  let fs: FileSystem | undefined
  let args: string[] | undefined
  try {
    let issue: ReturnType<typeof inputStatus>
    // The dependency can warn about document-derived values. This scope is
    // private to one worker/job and does not change application console behavior.
    const warn = console.warn
    console.warn = () => {}
    try {
      // Parsed solely for signature/encryption/quota checks; send original bytes to the writer.
      const doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: true })
      issue = inputStatus(doc)
    } catch { return { error: 'invalid' } }
    finally { console.warn = warn }
    if (issue) return { error: issue }
    validateProtectionSettings(request)
    // Swallow parser logs and diagnostics; errors never echo argv or file data.
    const options = { locateFile: () => wasmUrl, print: () => {}, printErr: () => {} }
    const qpdf = await createQpdf(options)
    fs = qpdf.FS as FileSystem
    fs.writeFile(sourcePath, input)
    args = encryptionArgs(request)
    if (qpdf.callMain(args) !== 0) return { error: 'engine' }
    const { size } = fs.stat(resultPath)
    if (size > maximumOutputBytes) return { error: 'oversize' }
    const output = fs.readFile(resultPath).slice()
    if (output.byteLength < 5 || [37, 80, 68, 70, 45].some((byte, i) => byte !== output[i])) return { error: 'engine' }
    return { output }
  } catch {
    return { error: 'engine' }
  } finally {
    if (args) args.fill('')
    request.openPassword = request.ownerPassword = ''
    input.fill(0)
    // The main thread always terminates this single-use worker on completion.
    for (const path of [sourcePath, resultPath]) {
      try { fs?.unlink(path) } catch { /* Missing after a failed job. */ }
    }
  }
}

const workerScope = self as unknown as {
  addEventListener(type: 'message', handler: (event: MessageEvent<ProtectionRequest>) => void, options: { once: true }): void
  postMessage(reply: ProtectionReply, transfer?: Transferable[]): void
}

workerScope.addEventListener('message', async event => {
  const reply = await protect(event.data)
  workerScope.postMessage(reply, 'output' in reply ? [reply.output.buffer] : [])
}, { once: true })
