import { describe, expect, it, vi } from 'vitest'
import { inspectStaticWebp, normalizeStaticWebpBatch, WEBP_CANDIDATE_LIMITS } from '../engines/staticWebpCandidate'
import { prepareStaticWebpWorkspace,webpSelectionIssue } from '../tools/staticWebpWorkspace'
import { png } from './imageFixtures'

function riff(...chunks: [string, Uint8Array][]): Uint8Array {
  const size = 12 + chunks.reduce((n, [, bytes]) => n + 8 + bytes.length + (bytes.length & 1), 0)
  const data = new Uint8Array(size), view = new DataView(data.buffer)
  const fourcc = (s: string, offset: number) => data.set([...s].map(c => c.charCodeAt(0)), offset)
  fourcc('RIFF', 0); view.setUint32(4, size - 8, true); fourcc('WEBP', 8)
  let pos = 12
  for (const [type, bytes] of chunks) {
    fourcc(type, pos); view.setUint32(pos + 4, bytes.length, true); data.set(bytes, pos + 8)
    pos += 8 + bytes.length + (bytes.length & 1)
  }
  return data
}
function frame(width: number, height: number) {
  const bytes = new Uint8Array([0x2f, 0, 0, 0, 0, 0])
  new DataView(bytes.buffer).setUint32(1, (width - 1) | ((height - 1) << 14), true)
  return bytes
}
const x = (flags: number, w = 3, h = 5) => Uint8Array.of(flags, 0, 0, 0, w - 1, 0, 0, h - 1, 0, 0)
const vp8 = Uint8Array.of(0x30, 0, 0, 0x9d, 1, 0x2a, 3, 0, 5, 0, 0)
const alpha = Uint8Array.of(1, 0)
const bad = (data: Uint8Array, reason: string) => expect(() => inspectStaticWebp(data)).toThrow(expect.objectContaining({ reason }))

describe('static WebP candidate admission', () => {
  it('reads accepted frame/container dimensions without assuming byte offset zero', () => {
    const simple = riff(['VP8L', frame(3, 5)])
    const pooled = new Uint8Array(simple.length + 13); pooled.set(simple, 9)
    expect(inspectStaticWebp(pooled.subarray(9, 9 + simple.length))).toEqual({ width: 3, height: 5 })
    expect(inspectStaticWebp(riff(['VP8 ', vp8]))).toEqual({ width: 3, height: 5 })
    expect(inspectStaticWebp(riff(['VP8X', x(0x10)], ['ALPH', alpha], ['VP8 ', vp8]))).toEqual({ width: 3, height: 5 })
  })
  it('refuses animation, extra profiles and ambiguous structure before decoding', () => {
    const f = ['VP8L', frame(3, 5)] satisfies [string, Uint8Array]
    bad(riff(['VP8X', x(2)], f), 'animation')
    bad(riff(['ANIM', new Uint8Array(6)]), 'animation')
    bad(riff(['ANMF', new Uint8Array(16)]), 'animation')
    for (const flag of [4, 8, 32]) bad(riff(['VP8X', x(flag)], f), 'profile')
    bad(riff(f, ['EXIF', new Uint8Array(12)]), 'profile')
    bad(riff(f, f), 'container')
    bad(riff(['VP8X', x(0, 4)], f), 'container')
    bad(riff(['VP8X', x(0x10)], ['VP8 ', vp8]), 'container')
    bad(riff(['VP8X', x(0x10)], ['ALPH', Uint8Array.of(0, 1)], ['VP8 ', vp8]), 'container')
    bad(riff(['ALPH', alpha], ['VP8 ', vp8]), 'container')
    const truncated = riff(f).subarray(0, 23)
    bad(truncated, 'container')
    const odd = riff(['VP8 ', vp8]); odd[odd.length - 1] = 1
    bad(odd, 'container')
    bad(riff(['VP8L', frame(4097, 1)]), 'limits')
    bad(riff(['VP8L', frame(2001, 2000)]), 'limits')
    expect(inspectStaticWebp(riff(['VP8L', frame(2000, 2000)]))).toEqual({ width: 2000, height: 2000 })
  })
  it('refuses non-displayed VP8 frames, empty partitions, forged lengths and post-frame chunks', () => {
    const hidden = vp8.slice(); hidden[0] &= ~0x10
    bad(riff(['VP8 ',hidden]),'container')
    const empty = vp8.slice(); empty[0] = 0x10
    bad(riff(['VP8 ',empty]),'container')
    const tooBigPartition = vp8.slice(); tooBigPartition[0] = 0x50
    bad(riff(['VP8 ',tooBigPartition]),'container')
    const good = riff(['VP8 ',vp8])
    const corruptLength = good.slice(); new DataView(corruptLength.buffer).setUint32(16, 0xffff_ffff, true)
    bad(corruptLength,'container')
    bad(riff(['VP8 ',vp8],['JUNK',Uint8Array.of(1)]),'profile')
    bad(riff(['VP8X',x(0)],['VP8X',x(0)],['VP8 ',vp8]),'container')
  })
  it('rejects inconsistent Blob lengths and read errors without native decoding', async () => {
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap',bitmap)
    const good = riff(['VP8L',frame(3,5)])
    const inconsistent = {size:good.byteLength-1,arrayBuffer:async()=>good.buffer} as unknown as Blob
    const broken = {size:good.byteLength,arrayBuffer:async()=>{throw Error('not available')}} as unknown as Blob
    try {
      await expect(normalizeStaticWebpBatch([inconsistent])).rejects.toMatchObject({reason:'container'})
      await expect(normalizeStaticWebpBatch([broken])).rejects.toMatchObject({reason:'decode'})
      expect(bitmap).not.toHaveBeenCalled()
    } finally {vi.unstubAllGlobals()}
  })
  it('checks cumulative PNG size and discards late encoder results, releasing canvases and bitmaps', async () => {
    const good = new Blob([Uint8Array.from(riff(['VP8L',frame(3,5)]))])
    const bitmapClose=vi.fn()
    const bitmap=vi.fn(async()=>({width:3,height:5,close:bitmapClose}))
    const cancelled=new AbortController()
    let stopDuringEncode=false
    const canvases: Array<{width:number;height:number}>=[]
    const canvas=vi.fn(()=>{
      const work={width:0,height:0,getContext:()=>({drawImage:vi.fn()}),
        toBlob:(done:(blob:Blob)=>void)=>{
          if(stopDuringEncode)cancelled.abort()
          // Simulate native encoder accounting without allocating a large Blob.
          done({type:'image/png',size:WEBP_CANDIDATE_LIMITS.maxTotalPngBytes/2+1} as Blob)
        },
      }
      canvases.push(work);return work
    })
    vi.stubGlobal('createImageBitmap',bitmap);vi.stubGlobal('document',{createElement:canvas})
    try {
      await expect(normalizeStaticWebpBatch([good,good,good])).rejects.toMatchObject({reason:'limits'})
      expect(bitmap).toHaveBeenCalledTimes(2)
      stopDuringEncode=true
      await expect(normalizeStaticWebpBatch([good,good],cancelled.signal)).rejects.toMatchObject({reason:'cancelled'})
      expect(bitmap).toHaveBeenCalledTimes(3)
      expect(bitmapClose).toHaveBeenCalledTimes(3)
      expect(canvases.every(work=>work.width===0&&work.height===0)).toBe(true)
    } finally {vi.unstubAllGlobals()}
  })
  it('rejects compressed/aggregate size before any read and aggregate pixels before any decode', async () => {
    const arrayBuffer = vi.fn()
    const limits = WEBP_CANDIDATE_LIMITS
    const fake = (size: number) => ({ size, arrayBuffer }) as unknown as Blob
    await expect(normalizeStaticWebpBatch([fake(limits.maxFileBytes + 1)])).rejects.toMatchObject({reason:'limits'})
    await expect(normalizeStaticWebpBatch([fake(limits.maxFileBytes), fake(limits.maxFileBytes), fake(1)])).rejects.toMatchObject({reason:'limits'})
    await expect(normalizeStaticWebpBatch(Array.from({ length: limits.maxFiles + 1 }, () => fake(20)))).rejects.toMatchObject({reason:'limits'})
    expect(arrayBuffer).not.toHaveBeenCalled()
    const w = new Blob([Uint8Array.from(riff(['VP8L', frame(2000, 1500)]))])
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap', bitmap)
    try { await expect(normalizeStaticWebpBatch([w,w,w])).rejects.toMatchObject({reason:'limits'}) }
    finally { vi.unstubAllGlobals() }
    expect(bitmap).not.toHaveBeenCalled()
  })
  it('discards late native results and closes bitmaps when cancelled or dimensions disagree', async () => {
    const good = new Blob([Uint8Array.from(riff(['VP8L', frame(3, 5)]))])
    const closed = vi.fn(), stop = new AbortController(); stop.abort()
    const bitmap = vi.fn(async () => ({ width:3, height:5, close:closed }))
    vi.stubGlobal('createImageBitmap', bitmap)
    const canvas = vi.fn()
    vi.stubGlobal('document', { createElement:canvas })
    try {
      await expect(normalizeStaticWebpBatch([good,good], stop.signal)).rejects.toMatchObject({reason:'cancelled'})
      expect(bitmap).not.toHaveBeenCalled()
      const current = new AbortController()
      bitmap.mockImplementationOnce(async () => { current.abort(); return {width:3, height:5,close:closed} })
      await expect(normalizeStaticWebpBatch([good, good], current.signal)).rejects.toMatchObject({reason:'cancelled'})
      bitmap.mockImplementationOnce(async () => ({width:4,height:5,close:closed}))
      await expect(normalizeStaticWebpBatch([good])).rejects.toMatchObject({reason:'decode'})
      expect(bitmap).toHaveBeenCalledTimes(2)
      expect(closed).toHaveBeenCalledTimes(2)
      expect(canvas).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })
})

describe('explicit WebP workspace handoff',()=>{
 it('refuses non-WebP selection and encoded limits before preparation',()=>{
  expect(webpSelectionIssue([{name:'image.gif',size:50}])).toBe('format')
  expect(webpSelectionIssue([{name:'image.tiff',size:50}])).toBe('format')
  expect(webpSelectionIssue([{name:'image.webp',size:WEBP_CANDIDATE_LIMITS.maxFileBytes+1}])).toBe('limits')
  expect(webpSelectionIssue([{name:'image.WEBP',size:50}])).toBeNull()
 })
 it('rechecks PNG dimensions and orientation and uses unique safe copy names',async()=>{
  const data=Uint8Array.from(riff(['VP8L',frame(3,5)]))
  const files=[new File([data],'same.webp'),new File([data],'same.webp')]
  let payload=new Blob([Uint8Array.from(png(3,5))],{type:'image/png'})
  const close=vi.fn()
  vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:3,height:5,close})))
  vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>({drawImage:vi.fn()}),toBlob:(done:(blob:Blob)=>void)=>done(payload)})})
  try{
   const valid=await prepareStaticWebpWorkspace(files,new AbortController().signal)
   expect(valid.map(f=>f.displayName)).toEqual(['1-same-from-webp.png','2-same-from-webp.png'])
   expect(valid.every(f=>f.bytes.length===payload.size)).toBe(true)
   payload=new Blob([Uint8Array.from(png(5,3))],{type:'image/png'})
   await expect(prepareStaticWebpWorkspace(files,new AbortController().signal)).rejects.toMatchObject({reason:'decode'})
   payload=new Blob([Uint8Array.from(png(3,5,6))],{type:'image/png'})
   await expect(prepareStaticWebpWorkspace(files,new AbortController().signal)).rejects.toMatchObject({reason:'decode'})
  }finally{vi.unstubAllGlobals()}
 })
 it('keeps a single native preparation in flight through cancellation and permits a fresh retry',async()=>{
  const data=Uint8Array.from(riff(['VP8L',frame(3,5)])),files=[new File([data],'ordinary.webp')]
  const ctrl=new AbortController(),close=vi.fn()
  let started!:()=>void,release!:()=>void
  const entered=new Promise<void>(r=>{started=r}),gate=new Promise<void>(r=>{release=r})
  const bitmap=vi.fn(async()=>{started();await gate;return {width:3,height:5,close}})
  vi.stubGlobal('createImageBitmap',bitmap)
  vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>({drawImage:vi.fn()}),toBlob:(done:(blob:Blob)=>void)=>done(new Blob([Uint8Array.from(png(3,5))],{type:'image/png'}))})})
  try{
   const first=prepareStaticWebpWorkspace(files,ctrl.signal);await entered;ctrl.abort()
   await expect(prepareStaticWebpWorkspace(files,new AbortController().signal)).rejects.toMatchObject({reason:'decode'})
   release();await expect(first).rejects.toMatchObject({reason:'cancelled'});expect(close).toHaveBeenCalledTimes(1)
   const result=await prepareStaticWebpWorkspace(files,new AbortController().signal)
   expect(result).toHaveLength(1);expect(bitmap).toHaveBeenCalledTimes(2);expect(close).toHaveBeenCalledTimes(2)
  }finally{release();vi.unstubAllGlobals()}
 })
})
