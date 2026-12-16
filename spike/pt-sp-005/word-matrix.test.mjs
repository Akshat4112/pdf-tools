import test from 'node:test'
import assert from 'node:assert/strict'
import { planOcrRasterWordMatrix, planOcrWordMatrix } from './word-matrix.mjs'

const width = 300
const height = 400
const box = { x0: 20, x1: 80, y0: 10, y1: 50 }
const measure = size => size * 2
const transforms = [
  [2,0,0,-2,-90,940], [0,2,2,0,-120,-90],
  [-2,0,0,2,490,-120], [0,-2,-2,0,940,490],
]
function close(actual, expected) {
  assert(actual.every((x,i) => Math.abs(x-expected[i]) < 1e-10), String(actual))
}

for (const [i, transform] of transforms.entries()) {
  test(`quarter turn ${i * 90} maps the three OCR corners on a translated page`, () => {
    const {fontSize,matrix:[u,v,s,t,x,y]} = planOcrWordMatrix({width,height,transform},box,measure)
    assert.equal(fontSize,20)
    const [a,b,c,d,e,f] = transform
    const toViewport = (x,y) => [a*x+c*y+e,b*x+d*y+f]
    close(toViewport(x,y),[box.x0,box.y1])
    close(toViewport(x+u*measure(fontSize),y+v*measure(fontSize)),[box.x1,box.y1])
    close(toViewport(x+s*fontSize,y+t*fontSize),[box.x0,box.y0])
  })
}

test('fractional viewport and an exact edge are supported without clamping', () => {
  const v={width:300.25,height:400.75,transform:[1.25,0,0,-1.25,-0.5,403.75]}
  const exact={x0:0,x1:v.width,y0:0,y1:v.height}
  assert.equal(planOcrWordMatrix(v,exact,measure).fontSize,320.6)
  assert.throws(() => planOcrWordMatrix(v,{...exact,y1:401},measure), /outside/)
})

test('refuses inverted, outside, nonfinite and zero-area boxes before measuring', () => {
  const v={width,height,transform:transforms[0]}
  for(const b of [{...box,x0:-1},{...box,x1:box.x0},{...box,y1:Infinity},{...box,y0:51}]) {
    assert.throws(() => planOcrWordMatrix(v,b,() => assert.fail('unexpected measurement')), /outside/)
  }
})

test('refuses unflipped, shear, unequal scale and singular viewport matrices', () => {
  for(const transform of [[2,0,0,2,0,0],[2,1,0,-2,0,0],[2,0,0,-3,0,0],[0,0,0,0,0,0]]) {
    assert.throws(() => planOcrWordMatrix({width,height,transform},box,measure), /quarter-turn/)
  }
})

test('refuses degenerate or nonfinite glyph measurements', () => {
  const v={width,height,transform:transforms[0]}
  for(const g of [0,-1,Infinity,NaN]) assert.throws(() => planOcrWordMatrix(v,box,()=>g), /glyph width/)
})

test('2× OCR needs its inverse transform even when raw coordinates pass bounds', () => {
  const v={width:300.25,height:400.75,transform:[0,1.25,1.25,0,-0.5,-50]}
  const within={x0:70,x1:110,y0:40,y1:54}
  const twice={x0:140,x1:220,y0:80,y1:108}
  const base=planOcrWordMatrix(v,within,measure)
  assert.notDeepEqual(planOcrWordMatrix(v,twice,measure),base)
  assert.deepEqual(planOcrRasterWordMatrix(v,twice,{width:601,height:802,scale:2,offsetX:0,offsetY:0},measure),base)
})

test('translated crop and 2× raster preserve a fractional near-edge box', () => {
  const v={width:300.25,height:400.75,transform:transforms[3]}
  const data={width:51,height:41,scale:2,offsetX:-550,offsetY:-760}
  const near={x0:280,x1:300.25,y0:389,y1:400.5}
  const mapped={x0:10,x1:50.5,y0:18,y1:41}
  assert.deepEqual(planOcrRasterWordMatrix(v,mapped,data,measure),planOcrWordMatrix(v,near,measure))
  assert.throws(()=>planOcrRasterWordMatrix(v,{...mapped,x1:51},data,measure),/outside the OCR viewport/)
  assert.throws(()=>planOcrRasterWordMatrix(v,{...mapped,x1:51.1},data,measure),/outside the OCR raster/)
})

test('missing or invalid raster provenance cannot silently fall back to identity', () => {
  const v={width,height,transform:transforms[0]}
  const ok={width:300,height:400,scale:1,offsetX:0,offsetY:0}
  assert.deepEqual(planOcrRasterWordMatrix(v,box,ok,measure),planOcrWordMatrix(v,box,measure))
  for(const raster of [undefined,{...ok,offsetX:undefined},{...ok,scale:0},{...ok,scale:Infinity},{...ok,width:300.5}]) {
    assert.throws(()=>planOcrRasterWordMatrix(v,box,raster,()=>assert.fail('unexpected measurement')),/raster mapping/)
  }
})
