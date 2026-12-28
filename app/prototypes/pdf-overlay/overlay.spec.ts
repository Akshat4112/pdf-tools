import {test,expect} from 'vitest'
import {overlayFixture as input} from './fixture'
import {writeFileSync} from 'node:fs'
import {overlayDocuments,defaults} from './overlay'
test('equal mixed rotations/crop origins; opacity and offset; independently reparse geometry',async()=>{
 const base=await input(false),top=await input(true),result=await overlayDocuments(base,top,{...defaults,scale:.5,dx:10,dy:5})
 expect(result.plan).toHaveLength(4)
 expect(result.output.verified).toBe(true)
 expect(result.plan[0].x).toBeCloseTo(77)
 if(process.env.OVERLAY_RECEIPT_DIR){
  for(const [name,bytes] of [['base',base.bytes],['top',top.bytes],['result',result.output.bytes]] as const) writeFileSync(process.env.OVERLAY_RECEIPT_DIR+'/'+name+'.pdf',bytes)
 }
},30000)
test('reject out of bounds placement',async()=>{
 await expect(overlayDocuments(await input(false),await input(true),{...defaults,dx:200})).rejects.toThrow('outside')
},30000)
test('refuses any non-approved role/size before PDF processing and reports a generic candidate error',async()=>{
 const base=input(false),top=input(true)
 await expect(overlayDocuments(top,base,defaults)).rejects.toMatchObject({code:'E-CONFIG-01',message:'Only the built-in ordinary synthetic fixture pair is supported.'})
 await expect(overlayDocuments({displayName:'not-approved.pdf',bytes:new Uint8Array()},top,defaults)).rejects.toMatchObject({code:'E-CONFIG-01',message:'Only the built-in ordinary synthetic fixture pair is supported.'})
 // Same-size ordinary synthetic byte buffer in the wrong role also fails the digest, not a parser.
 const baseWrongSizeAtRole={displayName:'not-approved.pdf',bytes:new Uint8Array(top.bytes.length)}
 await expect(overlayDocuments(base,baseWrongSizeAtRole,defaults)).rejects.toMatchObject({code:'E-CONFIG-01',message:'Only the built-in ordinary synthetic fixture pair is supported.'})
})
test('cancelled synthetic request has no output and clean retry succeeds',async()=>{
 const controller=new AbortController()
 const pending=overlayDocuments(input(false),input(true),defaults,controller.signal)
 controller.abort()
 await expect(pending).rejects.toMatchObject({name:'AbortError'})
 const retried=await overlayDocuments(input(false),input(true),defaults)
 expect(retried.output.verified).toBe(true)
})

test('fixed source rectangles at top-left full proportional fit and three opacity settings',async()=>{
 const base=input(false),top=input(true),beforeBase=base.bytes.slice(),beforeTop=top.bytes.slice()
 const options={...defaults,scale:1,dx:0,dy:0,alignment:'top-left' as const}
 for(const opacity of [.05,.5,1]){
  const result=await overlayDocuments(base,top,{...options,opacity})
  expect(result.output.verified).toBe(true)
  expect(result.plan).toHaveLength(4)
  for(const plan of result.plan)expect(plan.scale).toBeCloseTo(1.8)
  if(process.env.OVERLAY_RECEIPT_DIR)writeFileSync(process.env.OVERLAY_RECEIPT_DIR+'/top-left-'+opacity+'.pdf',result.output.bytes)
 }
 expect(base.bytes).toEqual(beforeBase)
 expect(top.bytes).toEqual(beforeTop)
 if(process.env.OVERLAY_RECEIPT_DIR){
  writeFileSync(process.env.OVERLAY_RECEIPT_DIR+'/variant-base.pdf',base.bytes)
  writeFileSync(process.env.OVERLAY_RECEIPT_DIR+'/variant-top.pdf',top.bytes)
 }
},60000)
