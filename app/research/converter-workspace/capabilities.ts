/**
 * #219 unmounted capability contract. Preflight is not format certification,
 * conversion, or permission to expose a unified workspace. Existing engines
 * must fully parse, enforce their own quotas and verify every result.
 */
import { IMAGE_LIMITS, readImageMetadata } from '../../src/engines/imageMetadata'
import { QUOTAS, TOOLS, type ToolId, type OutputKind } from '../../src/registry'
import { validateFile, type FileKind } from '../../src/validation/validate'

export type ConversionId = 'image-pdf' | 'page-jpg' | 'page-png' | 'text-layer' | 'original-jpeg'
type Choice = Readonly<{
  id: ConversionId
  tool: ToolId
  input: readonly FileKind[]
  output: OutputKind
  delivery: 'pdf' | 'jpeg-images-and-zip' | 'png-images-and-zip' | 'txt-or-no-text' | 'jpeg-zip-or-no-images'
  limitation: string
}>
const choices: readonly Choice[] = Object.freeze([
  { id: 'image-pdf', tool: 'images-to-pdf', input: ['jpeg', 'png'], output: 'pdf',
    delivery: 'pdf', limitation: 'Static JPG/PNG pages; no OCR or native image editing.' },
  { id: 'page-jpg', tool: 'pdf-to-jpg', input: ['pdf'], output: 'zip',
    delivery: 'jpeg-images-and-zip', limitation: 'Rasterized visible page images, not original embedded objects.' },
  { id: 'page-png', tool: 'pdf-to-png', input: ['pdf'], output: 'zip',
    delivery: 'png-images-and-zip', limitation: 'Rasterized visible page images, not editable vector/text objects.' },
  { id: 'text-layer', tool: 'pdf-to-text', input: ['pdf'], output: 'txt',
    delivery: 'txt-or-no-text', limitation: 'Existing selectable text only; no OCR, layout or structured reconstruction.' },
  { id: 'original-jpeg', tool: 'extract-images', input: ['pdf'], output: 'zip',
    delivery: 'jpeg-zip-or-no-images', limitation: 'Supported original JPEG streams only; distinct from rendered pages.' },
].map(row => Object.freeze({ ...row, input: Object.freeze(row.input) })) as Choice[])

type SelectionFile = Readonly<{ name: string; bytes: Uint8Array }>
type Preflight = Readonly<{
  state: 'preflight-only'
  input: 'pdf' | 'images'
  fileCount: number
  byteCount: number
  choices: readonly Choice[]
  processing: 'local-only'
}>
type Refusal = Readonly<{
  state: 'refused'
  reason: 'empty-selection' | 'bounds' | 'unsupported-input' | 'invalid-input' |
    'mixed-selection' | 'multiple-pdfs' | 'unsupported-pair'
  choices: readonly []
}>
type PreflightResult = Preflight | Refusal
const refused = (reason: Refusal['reason']): Refusal =>
  Object.freeze({ state: 'refused', reason, choices: Object.freeze([]) as readonly [] })

function suffixKind(name: string): FileKind | undefined {
  if (typeof name !== 'string' || name.length > 255) return undefined
  const extension = name.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase()
  if (extension === 'pdf') return 'pdf'
  if (extension === 'jpg' || extension === 'jpeg') return 'jpeg'
  if (extension === 'png') return 'png'
  return undefined
}

/** Detect a supported selection using extension + existing bounded byte gate.
 * Metadata and allowed choice only; no input bytes, names, URL or side effects
 * in the result. A PDF header is not a full parse. The selected engine must
 * revalidate the exact source bytes before conversion. */
export function inspectConversionSelection(files: readonly SelectionFile[]): PreflightResult {
  if (!Array.isArray(files) || files.length === 0) return refused('empty-selection')
  if (files.length > QUOTAS.maxPages) return refused('bounds')
  let byteCount = 0, pixels = 0
  const kinds: FileKind[] = []
  for (const file of files) {
    if (!file || !(file.bytes instanceof Uint8Array) || file.bytes.byteLength === 0) return refused('invalid-input')
    byteCount += file.bytes.byteLength
    if (byteCount > QUOTAS.maxInputBytes) return refused('bounds')
    const expected = suffixKind(file.name)
    if (!expected) return refused('unsupported-input')
    try {
      const validated = validateFile(file.name, file.bytes, expected === 'pdf' ? 'pdf' : 'image')
      if (validated.kind !== expected) return refused('invalid-input')
      if (expected !== 'pdf') {
        const image = readImageMetadata(file.bytes)
        if (image.kind !== expected) return refused('invalid-input')
        pixels += image.width * image.height
        if (pixels > IMAGE_LIMITS.totalPixels) return refused('bounds')
      }
      kinds.push(expected)
    } catch { return refused('invalid-input') }
  }
  const pdfCount = kinds.filter(kind => kind === 'pdf').length
  if (pdfCount && pdfCount !== files.length) return refused('mixed-selection')
  if (pdfCount > 1) return refused('multiple-pdfs')
  // Only a fixed converter allowlist, additionally intersected with the current
  // implemented registry. Do not infer generic ZIP/input conversion or
  // propagate newly implemented tools here without review.
  const offered = choices.filter(choice => kinds.every(kind => choice.input.includes(kind)) &&
    TOOLS.some(tool => tool.id === choice.tool && tool.implemented &&
      tool.outputKind === choice.output && kinds.every(kind => tool.acceptedInputs.includes(kind)) &&
      (tool.category === 'convert-to-pdf' || tool.category === 'convert-from-pdf')))
  return Object.freeze({ state: 'preflight-only', input: pdfCount ? 'pdf' : 'images',
    fileCount: files.length, byteCount, choices: Object.freeze(offered), processing: 'local-only' })
}

/** Re-evaluate the exact selection for each requested pair. This is a research
 * route-resolution result, not a job dispatch or publication API. */
export function resolveConversionPair(files: readonly SelectionFile[], requested: string) {
  const inspected = inspectConversionSelection(files)
  if (inspected.state === 'refused') return inspected
  const selected = inspected.choices.find(choice => choice.id === requested)
  return selected ? Object.freeze({ state: 'preflight-only' as const, selected,
    processing: 'local-only' as const, requires: 'strict-engine-validation-and-output-readback' as const })
    : refused('unsupported-pair')
}
