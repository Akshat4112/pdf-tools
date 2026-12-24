import {test,expect} from 'vitest'
import {placement,tintPixels,defaults} from '../tools/rasterOverlayPlan'
import {inspectOrdinary} from '../tools/rasterOverlayFlow'
import {ordinaryFixture,formFixture} from './rasterOverlayFixtures'
test('mixed geometry placement and rejected outside offsets',()=>{
 const p=placement({width:260,height:180},{width:140,height:100},{...defaults,scale:.5,dx:10,dy:5})
 expect(p.x).toBeCloseTo(77);expect(p.y).toBeCloseTo(40);expect(p.w).toBeCloseTo(126)
 expect(()=>placement({width:260,height:180},{width:140,height:100},{...defaults,dx:200})).toThrow('outside')
})
test('luminance tint preserves transparent input, black ink, and makes white transparent',()=>{
 const pixels=new Uint8ClampedArray([0,0,0,255,255,255,255,255,0,0,0,128,255,0,0,0])
 tintPixels(pixels,'red')
 expect([...pixels]).toEqual([255,0,0,255,255,0,0,0,255,0,0,128,255,0,0,0])
})
test('small ordinary mixed rotated pages admitted; original input bytes unchanged',async()=>{
 const source=await ordinaryFixture(false),before=source.bytes.slice()
 const result=await inspectOrdinary(source,new AbortController().signal)
 try{expect(result.pages.map(p=>[p.geometry.width,p.geometry.height,p.geometry.rotation])).toEqual([[260,180,0],[180,260,90],[260,180,180],[180,260,270]])}finally{await result.reader.destroy()}
 expect(source.bytes).toEqual(before)
})
test('ordinary interactive form and excess pages refused; cancellation preflight',async()=>{
 await expect(inspectOrdinary(await formFixture(),new AbortController().signal)).rejects.toBeDefined()
 await expect(inspectOrdinary(await ordinaryFixture(false,false,5),new AbortController().signal)).rejects.toBeDefined()
 const abort=new AbortController();abort.abort()
 await expect(inspectOrdinary(await ordinaryFixture(false),abort.signal)).rejects.toMatchObject({name:'AbortError'})
})

test('small ordinary opaque image XObject is admitted under declared dimensions',async()=>{
 const source=await ordinaryFixture(false,false,1,true)
 const result=await inspectOrdinary(source,new AbortController().signal)
 try{expect(result.pages).toHaveLength(1)}finally{await result.reader.destroy()}
})
