import { zipSync } from 'fflate'

// This spike packages only already-generated OOXML parts. It is not a ZIP or
// PPTX importer, and never accepts members/configuration from uploaded files.
const maxDeckBytes = 50 * 1024 * 1024
const maxEntries = 2048
const endOfCentralDirectoryBytes = 22
const localAndCentralHeaderBytes = 30 + 46
const generatedSegment = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

function assertPartName(name) {
  // OOXML generated names use a fixed ASCII package profile, including .rels.
  if (name === '[Content_Types].xml') return
  const allowed = name.length <= 255 && name.split('/').every(part =>
    (part === '.rels' || part === '_rels' || generatedSegment.test(part)) && !part.endsWith('.'),
  )
  if (!allowed) throw new RangeError('Invalid generated PPTX part name')
}

/**
 * Exact byte count for fflate's stored ZIP profile with plain ASCII names and
 * no comments, extras, directories or ZIP64. Call before copying parts to a
 * packaging worker; the worker should recheck before allocating the archive.
 */
export function planPptxPackage(parts, maxBytes = maxDeckBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > maxDeckBytes) {
    throw new RangeError('Invalid PPTX package budget')
  }
  if (!(parts instanceof Map) || parts.size < 1 || parts.size > maxEntries) {
    throw new RangeError('Invalid PPTX part count')
  }
  if (!parts.has('[Content_Types].xml') || !parts.has('_rels/.rels') || !parts.has('ppt/presentation.xml')) {
    throw new RangeError('Missing required generated PPTX parts')
  }

  let byteLength = endOfCentralDirectoryBytes
  let payloadBytes = 0
  for (const [name, content] of parts) {
    if (typeof name !== 'string' || !(content instanceof Uint8Array) || !content.byteLength) {
      throw new TypeError('Expected generated PPTX part bytes')
    }
    assertPartName(name)
    payloadBytes += content.byteLength
    byteLength += content.byteLength + localAndCentralHeaderBytes + 2 * name.length
    if (byteLength > maxBytes) throw new RangeError('PPTX package exceeds the output budget')
  }
  return { byteLength, payloadBytes, partCount: parts.size }
}

/** Synchronous by design; callers needing cancellation run it in a disposable worker. */
export function packPptxParts(parts, maxBytes) {
  const planned = planPptxPackage(parts, maxBytes)
  const entries = Object.create(null)
  for (const [name, content] of parts) entries[name] = content
  const bytes = zipSync(entries, { level: 0, mtime: new Date(2000, 0, 1) })
  if (bytes.byteLength !== planned.byteLength) {
    throw new RangeError('PPTX package differed from the preflight size')
  }
  return bytes
}
