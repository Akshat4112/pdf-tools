/** Fixed-purpose research prototype; no OCR engine, deskew, files or app wiring. */
import {setImmediate as yieldTurn} from 'node:timers/promises'

export const PREPROCESS_LIMITS = Object.freeze({side:1600,pixels:1_250_000,rowsPerTurn:16})

export function planPreprocessing(width,height,rotation=0){
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>=2&&n<=PREPROCESS_LIMITS.side)||
    width*height>PREPROCESS_LIMITS.pixels)
    throw new RangeError('Outside bounded synthetic OCR raster')
  if(![0,90,180,270].includes(rotation))
    throw new RangeError('Only explicit clockwise quarter turns are supported')
  const swap=rotation===90||rotation===270
  return Object.freeze({sourceWidth:width,sourceHeight:height,rotation,width:swap?height:width,height:swap?width:height})
}

/**
 * Map a half-open upper-left-origin box [left,top,right,bottom] in the
 * normalized raster back to the original raster, prior to PDF transformations.
 * This assumes discrete quarter turns only, no crop, deskew or scaling.
 */
export function originalBox(plan,box){
  const p=planPreprocessing(plan?.sourceWidth,plan?.sourceHeight,plan?.rotation)
  if(p.width!==plan.width||p.height!==plan.height)throw new RangeError('Inconsistent plan')
  if(!Array.isArray(box)||box.length!==4||![0,1,2,3].every(i=>Object.hasOwn(box,i)&&Number.isFinite(box[i])))
    throw new TypeError('Expected finite half-open box')
  const [l,t,r,b]=box
  if(l<0||t<0||r>p.width||b>p.height||l>=r||t>=b)
    throw new RangeError('Box outside normalized raster')
  const w=p.sourceWidth,h=p.sourceHeight
  switch(p.rotation){
    case 0:return [l,t,r,b]
    case 90:return [t,h-r,b,h-l]
    case 180:return [w-r,h-b,w-l,h-t]
    case 270:return [w-b,l,w-t,r]
  }
}

function alphaWhite(value,alpha){
  return Math.floor((value*alpha+255*(255-alpha)+127)/255)
}

/** Cooperative Node-only raster loop. The result is published only on success.
 * Input RGBA8 is snapshotted before yielding; original raster is never mutated.
 * No general parser/decoder or browser memory bound is implied.
 */
export async function preprocessRaster(frame,{rotation=0,signal}={}){
  const p=planPreprocessing(frame?.width,frame?.height,rotation)
  if(!(frame.rgba instanceof Uint8ClampedArray)||frame.rgba.length!==4*p.width*p.height||
     !(frame.rgba.buffer instanceof ArrayBuffer)||frame.rgba.buffer.resizable)
    throw new TypeError('Expected exact fixed RGBA8 raster')
  if(signal!==undefined&&!(signal instanceof AbortSignal))
    throw new TypeError('Expected AbortSignal')
  signal?.throwIfAborted()
  const src=Uint8ClampedArray.from(frame.rgba),out=new Uint8Array(p.width*p.height)
  for(let y=0;y<p.sourceHeight;y++){
    for(let x=0;x<p.sourceWidth;x++){
      const i=4*(y*p.sourceWidth+x),a=src[i+3]
      const r=alphaWhite(src[i],a),g=alphaWhite(src[i+1],a),b=alphaWhite(src[i+2],a)
      const luma=Math.floor((299*r+587*g+114*b+500)/1000)
      let xx=x,yy=y
      switch(rotation){
        case 90:xx=p.sourceHeight-1-y;yy=x;break
        case 180:xx=p.sourceWidth-1-x;yy=p.sourceHeight-1-y;break
        case 270:xx=y;yy=p.sourceWidth-1-x;break
      }
      out[yy*p.width+xx]=luma
    }
    if((y+1)%PREPROCESS_LIMITS.rowsPerTurn===0){
      await yieldTurn(undefined,{signal})
      signal?.throwIfAborted()
    }
  }
  signal?.throwIfAborted()
  return {plan:p,gray:out}
}
