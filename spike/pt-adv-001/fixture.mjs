import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {preprocessRaster,originalBox} from './preprocess.mjs'

if(process.argv.length!==2)throw new Error('Fixed synthetic fixture only; no input paths accepted')
const width=11,height=8,rgba=new Uint8ClampedArray(width*height*4)
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=4*(y*width+x)
  rgba.set(x>=2&&x<6&&y>=1&&y<4?[0,0,0,255]:
    [80+11*x,90+9*y,170-3*x,((x+y)%3)*100],i)
}
const sourceHash=createHash('sha256').update(rgba).digest('hex')
const dir=await mkdtemp(join(tmpdir(),'ocr-preprocess-fixed-'))
try{
  await writeFile(join(dir,'source.rgba'),rgba)
  const receipts=[]
  for(const rotation of [0,90,180,270]){
    const {plan,gray}=await preprocessRaster({width,height,rgba},{rotation})
    // PGM is used only as a transparent, uncompressed image interchange for
    // this fixture. It is an actual decodable grayscale raster, not an app output.
    await writeFile(join(dir,rotation+'.pgm'),Buffer.concat([
      Buffer.from('P5\n'+plan.width+' '+plan.height+'\n255\n','ascii'),Buffer.from(gray)]))
    const dark=[]
    for(let y=0;y<plan.height;y++)for(let x=0;x<plan.width;x++)
      if(gray[y*plan.width+x]<32)dark.push([x,y])
    if(dark.length!==12)throw new Error('Synthetic rectangle not recovered')
    const box=[Math.min(...dark.map(p=>p[0])),Math.min(...dark.map(p=>p[1])),
      Math.max(...dark.map(p=>p[0]))+1,Math.max(...dark.map(p=>p[1]))+1]
    receipts.push({rotation,width:plan.width,height:plan.height,box,original:originalBox(plan,box)})
  }
  if(createHash('sha256').update(rgba).digest('hex')!==sourceHash)throw new Error('Source changed')
  await writeFile(join(dir,'positions.json'),JSON.stringify(receipts))
  const independentlyVerified=execFileSync('python3',['-B',fileURLToPath(new URL('./verify.py',import.meta.url)),dir],{
    encoding:'utf8',timeout:10000,maxBuffer:16384
  })
  console.log(independentlyVerified.trim())
}finally{await rm(dir,{recursive:true,force:true})}
