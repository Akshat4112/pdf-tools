import { normalizeStaticWebpEntries,StaticWebpError,WEBP_CANDIDATE_LIMITS } from '../engines/staticWebpCandidate'
import { readableOutputStem } from '../security/fileNames'
import { readImageMetadata } from '../engines/imageMetadata'

export interface PreparedWebpImage{displayName:string;bytes:Uint8Array}
export type WebpSelectionIssue='format'|'limits'
export function webpSelectionIssue(files:readonly {name:string;size:number}[]):WebpSelectionIssue|null{
 if(!files.length||files.length>WEBP_CANDIDATE_LIMITS.maxFiles||files.some(f=>!Number.isSafeInteger(f.size)||f.size<=0||f.size>WEBP_CANDIDATE_LIMITS.maxFileBytes)||files.reduce((n,f)=>n+f.size,0)>WEBP_CANDIDATE_LIMITS.totalFileBytes)return 'limits'
 if(files.some(file=>!/\.webp$/i.test(file.name)))return 'format'
 return null
}
// Native bitmap/blob encoding cannot be forcibly interrupted. Even when the
// workspace is unmounted, don't admit a second candidate job until release.
let pending=false
export async function prepareStaticWebpWorkspace(files:readonly File[],signal:AbortSignal):Promise<PreparedWebpImage[]>{
 const check=()=>{if(signal.aborted)throw new StaticWebpError('cancelled','WebP preparation cancelled.')}
 check()
 const issue=webpSelectionIssue(files)
 if(issue)throw new StaticWebpError(issue==='limits'?'limits':'profile','Selection outside the static WebP scope.')
 if(pending)throw new StaticWebpError('decode','Previous native WebP preparation is still releasing its resources.')
 pending=true
 try{
  const outputs=await normalizeStaticWebpEntries(files,signal)
  check()
  if(outputs.length!==files.length)throw new StaticWebpError('decode','Incomplete WebP preparation.')
  const result:PreparedWebpImage[]=[]
  let total=0
  for(let i=0;i<outputs.length;i++){
   check();const {blob,dimensions}=outputs[i],bytes=new Uint8Array(await blob.arrayBuffer());check()
   total+=bytes.length
   if(bytes.length!==blob.size||total>WEBP_CANDIDATE_LIMITS.maxTotalPngBytes)throw new StaticWebpError('limits','Normalized PNG size exceeds the admitted bound.')
   const meta=readImageMetadata(bytes)
   if(meta.kind!=='png'||meta.orientation!==1||meta.width!==dimensions.width||meta.height!==dimensions.height)throw new StaticWebpError('decode','Normalized PNG does not match admitted geometry.')
   result.push({displayName:(i+1)+'-'+readableOutputStem(files[i].name,'image',40)+'-from-webp.png',bytes})
  }
  check();return result
 }finally{pending=false}
}
