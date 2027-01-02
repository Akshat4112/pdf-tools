/** Synthetic scan cleanup feasibility only. No camera, browser, files or UI. */
export const SCAN_LIMITS=Object.freeze({side:1600,pixels:1_250_000,pages:4,stackPixels:3_000_000})
export function validateRasterSize(width,height){
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>=2&&n<=SCAN_LIMITS.side)||width*height>SCAN_LIMITS.pixels)
    throw new RangeError('Outside bounded synthetic scan raster')
}
export function validateRaster(frame){
  if(!frame)throw new TypeError('Expected RGBA8 fixture')
  validateRasterSize(frame.width,frame.height)
  if(!(frame.rgba instanceof Uint8ClampedArray)||frame.rgba.length!==4*frame.width*frame.height)
    throw new TypeError('Expected exact RGBA8 raster size')
}
/** Explicit TL, TR, BR, BL clockwise order. No automatic corner detection. */
export function planPerspective(width,height,corners,outWidth,outHeight){
  validateRasterSize(width,height);validateRasterSize(outWidth,outHeight)
  if(!Array.isArray(corners)||corners.length!==4)throw new RangeError('Supply four manual corners')
  const pts=corners.map(p=>{
    if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[0]>width-1||p[1]<0||p[1]>height-1)
      throw new RangeError('Manual corner is outside raster')
    return [...p]
  })
  // Require the declared order, strict convexity and meaningful edge lengths.
  // Orientation is explicit: a wrongly chosen first corner is not auto-rotated.
  for(let i=0;i<4;i++){
    const [a,b,c]=[pts[i],pts[(i+1)%4],pts[(i+2)%4]]
    const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-b[0],ey=c[1]-b[1]
    if(Math.hypot(dx,dy)<4||dx*ey-dy*ex<16)throw new RangeError('Corners must form a clockwise nondegenerate convex quadrilateral')
  }
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=pts
  const dx1=x1-x2,dx2=x3-x2,dy1=y1-y2,dy2=y3-y2,sx=x0-x1+x2-x3,sy=y0-y1+y2-y3
  const det=dx1*dy2-dx2*dy1
  if(Math.abs(det)<16)throw new RangeError('Unstable perspective transform')
  const g=(sx*dy2-dx2*sy)/det,h=(dx1*sy-sx*dy1)/det
  const coeff=[x1-x0+g*x1,x3-x0+h*x3,x0,y1-y0+g*y1,y3-y0+h*y3,y0,g,h]
  // Denominator is affine in the normalized output rectangle. Bound all
  // four corners, which bounds the entire rectangle away from a projective pole.
  const denominator=[1,1+g,1+h,1+g+h]
  if(!coeff.every(Number.isFinite)||denominator.some(d=>d<0.05||d>20))
    throw new RangeError('Unstable projective denominator')
  return Object.freeze({width:outWidth,height:outHeight,coeff:Object.freeze(coeff)})
}
/** Map output pixel centers to the original raster; bilinear RGBA sampling,
 * alpha composited against white, explicit bounded exposure and a declared
 * clockwise quarter-turn of the rectified image only.
 */
export function rectifyScan(frame,options){
  validateRaster(frame)
  const {corners,width,height,grayscale=false,brightness=0,contrast=1,rotation=0}=options??{}
  if(![0,90,180,270].includes(rotation))throw new RangeError('Rotation must be 0, 90, 180 or 270 degrees clockwise')
  if(typeof grayscale!=='boolean'||!Number.isFinite(brightness)||brightness< -64||brightness>64||
    !Number.isFinite(contrast)||contrast<0.5||contrast>1.5)
    throw new RangeError('Brightness/contrast outside synthetic cleanup scope')
  const plan=planPerspective(frame.width,frame.height,corners,width,height)
  const [a,b,c,d,e,f,g,h]=plan.coeff
  const outWidth=rotation===90||rotation===270?height:width
  const outHeight=rotation===90||rotation===270?width:height
  // Write into final rotated coordinates, without allocating a second raster.
  const result=new Uint8ClampedArray(4*outWidth*outHeight)
  const clamp=n=>Math.min(255,Math.max(0,Math.round(n)))
  function sample(px,py,channel){
    const i=4*(py*frame.width+px),alpha=frame.rgba[i+3]/255
    return frame.rgba[i+channel]*alpha+255*(1-alpha)
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=x/(width-1),v=y/(height-1),den=g*u+h*v+1
    let xx=(a*u+b*v+c)/den,yy=(d*u+e*v+f)/den
    if(!Number.isFinite(xx)||!Number.isFinite(yy)||xx< -1e-7||xx>frame.width-1+1e-7||yy< -1e-7||yy>frame.height-1+1e-7)
      throw new RangeError('Perspective correction outside original raster')
    xx=Math.max(0,Math.min(frame.width-1,xx));yy=Math.max(0,Math.min(frame.height-1,yy))
    const x0=Math.floor(xx),y0=Math.floor(yy),x1=Math.min(x0+1,frame.width-1),y1=Math.min(y0+1,frame.height-1)
    const fx=xx-x0,fy=yy-y0
    const rgb=[0,1,2].map(ch=>{
      const top=(1-fx)*sample(x0,y0,ch)+fx*sample(x1,y0,ch)
      const bottom=(1-fx)*sample(x0,y1,ch)+fx*sample(x1,y1,ch)
      return (1-fy)*top+fy*bottom
    })
    if(grayscale){const gray=rgb[0]*0.299+rgb[1]*0.587+rgb[2]*0.114;rgb.fill(gray)}
    const [rx,ry]=rotation===90?[height-1-y,x]:rotation===180?[width-1-x,height-1-y]:rotation===270?[y,width-1-x]:[x,y]
    const i=4*(ry*outWidth+rx)
    for(let ch=0;ch<3;ch++)result[i+ch]=clamp((rgb[ch]-128)*contrast+128+brightness)
    result[i+3]=255
  }
  return {width:outWidth,height:outHeight,rgba:result}
}
