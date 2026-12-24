import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js'

// Evaluation-only. Deliberately refuse DEFLATE, ZIP64, encryption, directories,
// links, and nested formats: ordinary office archives still need new qualification.
export const limits = Object.freeze({ archiveBytes: 256 * 1024, entryBytes: 32 * 1024,
  aggregateBytes: 96 * 1024, entries: 16 })
const safePath = name => typeof name === 'string' && name.length <= 120 &&
  name.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(part) && !part.endsWith('.'))

// No filesystem extraction, no network, no content exposed before every member
// is preflighted. The caller supplies an allowlist for one declared format.
export async function inspectStoredArchive(bytes, allowed) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22 || bytes.length > limits.archiveBytes) {
    throw Error('archive exceeds supported input bounds')
  }
  if (typeof allowed !== 'function') throw TypeError('missing archive policy')
  const reader = new ZipReader(new Uint8ArrayReader(bytes), {
    strictness: 'strict', checkCrc32: true, checkOverlappingEntry: true,
    useWebWorkers: false,
  })
  try {
    const entries = []
    const names = new Set()
    let total = 0
    for await (const entry of reader.getEntriesGenerator({ strictness: 'strict' })) {
      if (entries.length >= limits.entries) throw Error('too many archive entries')
      const { filename, uncompressedSize, compressedSize } = entry
      if (!safePath(filename) || names.has(filename.toLowerCase()) || !allowed(filename)) {
        throw Error('unsafe, duplicate or unlisted archive entry')
      }
      if (entry.directory || entry.symlink || entry.encrypted || entry.zip64 || entry.diskNumberStart !== 0 ||
          entry.compressionMethod !== 0 || !Number.isSafeInteger(uncompressedSize) ||
          uncompressedSize <= 0 || uncompressedSize > limits.entryBytes || compressedSize !== uncompressedSize ||
          (total += uncompressedSize) > limits.aggregateBytes) {
        throw Error('unsupported storage method or archive size')
      }
      names.add(filename.toLowerCase())
      entries.push(entry)
    }
    if (!entries.length) throw Error('empty archive')
    const members = new Map()
    for (const entry of entries) {
      // Actual bytes are capped independently of declared sizes. Stored data
      // cannot expand; strict reader validates local/central headers and CRC.
      const data = new Uint8Array(entry.uncompressedSize)
      let written = 0
      await entry.getData(new WritableStream({ write(chunk) {
        if (written + chunk.length > data.length) throw Error('archive size mismatch')
        data.set(chunk, written)
        written += chunk.length
      } }), { strictness: 'strict', checkCrc32: true, checkOverlappingEntry: true, useWebWorkers: false })
      if (written !== data.length) throw Error('archive size mismatch')
      members.set(entry.filename, data)
    }
    return members
  } finally { await reader.close() }
}
