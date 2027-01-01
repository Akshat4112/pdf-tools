import { describe,expect,it,vi } from 'vitest'
import { openDocument } from '../engines/pdfjs'
import { ATTACHMENT_LIMITS,listDocumentAttachments } from '../tools/documentAttachmentsFlow'

vi.mock('../engines/pdfjs',()=>({openDocument:vi.fn()}))

describe('post-load attachment RPC cancellation',()=>{
 for(const method of ['metadata','attachments'] as const)for(const mode of ['user','deadline'] as const){
  it(`settles a held ${method} RPC on ${mode} cancellation and destroys the document`,async()=>{
   vi.useFakeTimers()
   try{
    let entered!:()=>void
    const started=new Promise<void>(resolve=>{entered=resolve})
    // PDF.js can orphan this callback when its owning worker is terminated.
    // The test deliberately never resolves or rejects the RPC.
    const orphan=()=>{entered();return new Promise<never>(()=>{})}
    const destroy=vi.fn(async()=>{})
    const getMetadata=vi.fn(method==='metadata'?orphan:async()=>({info:{EncryptFilterName:null,IsCollectionPresent:false}}))
    const getAttachments=vi.fn(method==='attachments'?orphan:async()=>null)
    vi.mocked(openDocument).mockResolvedValueOnce({numPages:1,getMetadata,getAttachments,destroy} as never)
    const controller=new AbortController()
    const outcome=listDocumentAttachments(new Uint8Array([1]),controller.signal).then(()=> 'resolved',()=> 'rejected')
    await started
    if(mode==='user'){controller.abort();await vi.advanceTimersByTimeAsync(0)}
    else await vi.advanceTimersByTimeAsync(ATTACHMENT_LIMITS.timeoutMs)
    expect(await Promise.race([outcome,Promise.resolve('still pending')])).toBe('rejected')
    expect(destroy).toHaveBeenCalledTimes(1)
    if(method==='metadata')expect(getAttachments).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
   }finally{vi.useRealTimers()}
  })
 }
})
