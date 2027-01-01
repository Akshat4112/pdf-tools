// Fixed authored local research fixture only. No user ZIP, no upload,
// no filesystem extraction, no arbitrary processing, no production route.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { png } from '../../src/__tests__/imageFixtures'
import { startImagesToPdf } from '../../src/tools/imagesToPdfFlow'
import type { VerifiedOutput } from '../../src/outputs/verify'
import { inspectStoredArchive, limits } from '../../spikes/format-admission/archive.mjs'

const names = ['portrait.png','notes.txt','corners.jpg','landscape.png','table.csv'] as const
const eligible = new Set<string>(['portrait.png','corners.jpg','landscape.png'])
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** Every member is generated or an existing authored synthetic test image. */
export function makeFixedZipFixture() {
  const members: Record<string, Uint8Array> = {
    'portrait.png': png(40,80),
    'notes.txt': new TextEncoder().encode('Inert synthetic note; not offered.'),
    'corners.jpg': new Uint8Array(readFileSync(new URL('../../e2e/images-engine/corners.jpg',import.meta.url))),
    'landscape.png': png(80,40),
    'table.csv': new TextEncoder().encode('Synthetic,Table\nA,B\n'),
  }
  return zipSync(members,{level:0,mtime:new Date(2026,0,1)})
}

/** No archive other than our known generated fixture may reach the reader. */
async function openFixedFixture(bytes: Uint8Array): Promise<{ members: Map<string, Uint8Array>; sourceSha256: string }> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > limits.archiveBytes) throw Error('Fixture outside bounds')
  const expected = makeFixedZipFixture()
  // Exact equality after a bounded length check; no hash-only trust of a
  // caller-provided identity, no arbitrary archive parsing.
  if (bytes.length !== expected.length || !bytes.every((b,i)=>b===expected[i])) throw Error('Only the authored synthetic ZIP fixture is admitted')
  const snapshot = Uint8Array.from(bytes)
  const members = await inspectStoredArchive(snapshot, (name: string) => names.some(n => n===name))
  if (members.size!==names.length || !names.every(n=>members.has(n))) throw Error('Unexpected fixture inventory')
  return { members, sourceSha256:digest(snapshot) }
}

export async function inspectFixedZipFixture(bytes: Uint8Array) {
  const {members,sourceSha256}=await openFixedFixture(bytes)
  return Object.freeze({ schema:'fixed-zip-fixture-v1' as const, sourceSha256,
    members:Object.freeze(names.map(name => Object.freeze({ name, bytes:members.get(name)!.byteLength,
      eligibility:eligible.has(name) ? 'existing-image-engine' as const : 'not-offered' as const }))),
    delivery:'separate-output-only' as const })
}

type Selection = Readonly<{
  sourceSha256: string
  selected: readonly string[]
  mode: string
}>

/** No implicit merge, no archive output. Exact selected sequence controls the
 * independently verified single-page outputs. Collect privately until all
 * accepted selections succeed; no partial result callback or external action. */
export async function convertFixedZipFixture(bytes: Uint8Array, selection: Selection): Promise<readonly VerifiedOutput[]> {
  const {mode,sourceSha256}=selection
  if (mode!=='separate' || !Array.isArray(selection.selected) || !selection.selected.length ||
      selection.selected.length>eligible.size) throw Error('Choose unique eligible members; separate PDFs only')
  const selected = [...selection.selected]
  if (new Set(selected).size!==selected.length || selected.some(name=>!eligible.has(name))) {
    throw Error('Choose unique eligible members; separate PDFs only')
  }
  const opened=await openFixedFixture(bytes)
  const {members}=opened
  if (opened.sourceSha256!==sourceSha256) throw Error('Stale fixture selection')
  const results: VerifiedOutput[] = []
  for (const name of selected) {
    const data=members.get(name)
    if (!data) throw Error('Missing selected member')
    const job=startImagesToPdf({images:[{displayName:name,bytes:data}],options:{
      pageSize:'original',orientation:'auto',marginPt:0,dpi:96,fit:'contain',background:'white',
    }})
    await job.completion
    if (job.state!=='done' || !job.result?.verified || job.result.expectedPages!==1) throw Error('No verified PDF result')
    results.push(job.result)
  }
  if (new Set(results.map(r=>r.name.toLowerCase())).size!==results.length) throw Error('Output name collision')
  return Object.freeze(results)
}
