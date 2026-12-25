import { readUncompressedText } from './documentAttachmentRaw'
interface Request{source:Uint8Array;id:string;rawName:string}
const scope=self as unknown as {onmessage:((e:MessageEvent<Request>)=>void)|null;postMessage:(message:{bytes?:Uint8Array;failed?:true},transfer?:Transferable[])=>void}
scope.onmessage=async({data})=>{
 try{
  const bytes=await readUncompressedText(data.source,data.id,data.rawName)
  const copied=new Uint8Array(bytes)
  scope.postMessage({bytes:copied},[copied.buffer])
 }catch{scope.postMessage({failed:true})}
}
