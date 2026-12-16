import test from 'node:test'
import assert from 'node:assert/strict'
import { planOcrWordMatrix } from './word-matrix.mjs'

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
